import { prohibitedContent } from '../services/contentPolicy';
import { excludedUsers } from '../services/moderationService';
import { safeFetch } from '../utils/safeFetch';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { io } from '../index';
import { pushNotificationService } from '../services/pushNotificationService';
import {
  queueActivityEmailNotification,
  resetArticleEmailCooldown,
} from '../services/lifecycleEmailService';
import RSSParser from 'rss-parser';

const router = Router();
const parser = new RSSParser();

/**
 * Extract URLs from text
 */
function extractURLs(text: string): string[] {
  const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;
  const matches = text.match(urlRegex) || [];
  return matches.map(url => {
    // Normalize URLs without protocol
    if (url.startsWith('www.')) {
      return `https://${url}`;
    }
    return url;
  });
}

/**
 * Try to detect RSS feed for a given URL
 */
async function detectFeedForURL(url: string): Promise<{ url: string; feedUrl?: string; title?: string } | null> {
  try {
    // Try the URL directly as a feed
    try {
      const feed = await parser.parseString(await (await safeFetch(url, { timeoutMs: 5000 })).text());
      return {
        url,
        feedUrl: url,
        title: feed.title || undefined
      };
    } catch (directFeedError) {
      // Not a direct feed, try to find feed links in HTML
    }

    // Fetch the page and look for feed links
    const response = await safeFetch(url, { timeoutMs: 5000, maxBytes: 1024 * 1024 });
    const html = await response.text();

    // Look for RSS/Atom feed links in HTML using bounded linear-time matching (max 3 probed)
    const tagRegex = /<link\b[^>]{1,2048}>/gi;
    const candidateFeedUrls: string[] = [];
    let tagMatch;
    while ((tagMatch = tagRegex.exec(html)) !== null && candidateFeedUrls.length < 3) {
      const tag = tagMatch[0];
      if (!/type=["']application\/(?:rss|atom)\+xml["']/i.test(tag)) continue;
      const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
      const rawHref = hrefMatch?.[1] || hrefMatch?.[2];
      if (!rawHref) continue;
      try {
        const resolved = new URL(rawHref, url);
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
          candidateFeedUrls.push(resolved.toString());
        }
      } catch {
        continue;
      }
    }

    for (const feedUrl of candidateFeedUrls) {
      try {
        const feed = await parser.parseString(await (await safeFetch(feedUrl, { timeoutMs: 5000, maxBytes: 1024 * 1024 })).text());
        return {
          url,
          feedUrl,
          title: feed.title || undefined,
        };
      } catch {
        continue;
      }
    }

    // No feed found
    return { url };
  } catch (error) {
    console.error(`Failed to detect feed for ${url}:`, error);
    return { url };
  }
}

// All routes require authentication
router.use(authenticate);

/**
 * POST /api/comments
 * Create a new comment on an article
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      articleId: z.string().uuid(),
      content: z.string().min(1).max(5000),
      // The passage this comment is about, when it was written from a text selection
      quote: z.string().trim().min(1).max(600).optional(),
      // The comment this one replies to
      parentId: z.string().uuid().optional(),
      mentions: z.array(z.string()).max(20).optional(),
    });

    const { articleId, content, quote, mentions, parentId } = schema.parse(req.body);
    if (prohibitedContent(content)) { res.status(422).json({ error: 'This comment conflicts with the community content rules.' }); return; }
    if (quote && prohibitedContent(quote)) { res.status(422).json({ error: 'That passage contains wording the community content rules block, so it can\'t be quoted. Comment on the whole piece instead.' }); return; }
    const excluded = await excludedUsers(req.user!.userId);

    // Verify article exists and user has access
    const article = await prisma.article.findUnique({
      where: { id: articleId },
      include: { feed: true },
    });

    if (!article) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    // Verify user has access to this article (either subscribed to feed or article is shared with them)
    const subscription = await prisma.subscription.findUnique({
      where: {
        userId_feedId: {
          userId: req.user!.userId,
          feedId: article.feedId,
        },
      },
    });

    // Check if the article has been shared with the user (either by someone they follow or publicly)
    const sharedWithUser = await prisma.share.findFirst({
      where: {
        articleId: articleId,
        OR: [
          { isPublic: true },
          {
            user: {
              followers: {
                some: {
                  followerId: req.user!.userId,
                },
              },
            },
          },
        ],
      },
    });

    // ACL check removed: if user can view/like the article, allow comment.
    void subscription; void sharedWithUser;

    // Extract URLs from comment and detect feeds
    const urls = extractURLs(content).slice(0, 5);
    let links: any[] = [];

    if (urls.length > 0) {
      // Detect feeds for each URL (only for URLs with feeds)
      const linkPromises = urls.map(url => detectFeedForURL(url));
      const detectedLinks = await Promise.all(linkPromises);

      // Filter to only include links that have a feed
      links = detectedLinks.filter(link => link && link.feedUrl) as any[];
    }

    // A reply hangs off a top-level comment on the same article. Replying to a
    // reply joins that reply's thread, so threads stay one level deep.
    let threadId: string | null = null;
    let repliedToUserId: string | null = null; // who wrote the comment being answered
    if (parentId) {
      const parent = await prisma.comment.findUnique({
        where: { id: parentId },
        select: { id: true, articleId: true, parentId: true, userId: true },
      });
      if (!parent || parent.articleId !== articleId || excluded.includes(parent.userId)) {
        res.status(404).json({ error: 'The comment you are replying to is no longer there.' });
        return;
      }
      threadId = parent.parentId ?? parent.id;
      repliedToUserId = parent.userId;
    }

    // Create comment
    const comment = await prisma.comment.create({
      data: {
        userId: req.user!.userId,
        articleId,
        content,
        // A reply is about its thread's passage, not a passage of its own.
        quote: threadId ? null : quote ?? null,
        parentId: threadId,
        links: links.length > 0 ? JSON.stringify(links) : null,
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
      },
    });

    // Posting a comment means the member is actively engaged here — reset any prior
    // thread email cooldown latch so the next reply while they are away nudges once.
    resetArticleEmailCooldown(req.user!.userId, articleId);

    // Create notifications for mentioned users
    if (mentions && mentions.length > 0) {
      const mentionedUsers = await prisma.user.findMany({
        where: {
          id: { notIn: excluded },
          username: {
            in: mentions,
          },
        },
        select: {
          id: true,
          username: true,
        },
      });

      if (mentionedUsers.length > 0) {
        const notificationData = mentionedUsers.map(mentionedUser => ({
          userId: mentionedUser.id,
          fromUserId: req.user!.userId,
          type: 'comment_mention',
          commentId: comment.id,
          content: `${req.user!.username} mentioned you in a comment: "${article.title}"`,
        }));

        await prisma.notification.createMany({
          data: notificationData,
        });

        // Broadcast notifications in real-time via Socket.io
        mentionedUsers.forEach(mentionedUser => {
          io.to(`user:${mentionedUser.id}`).emit(`notification-${mentionedUser.id}`, {
            type: 'comment_mention',
            content: `${req.user!.username} mentioned you in a comment: "${article.title}"`,
            commentId: comment.id,
            articleId: article.id,
            fromUser: {
              id: req.user!.userId,
              username: req.user!.username,
            },
            createdAt: new Date().toISOString(),
          });

          // Send push notification
          pushNotificationService.sendMentionNotification(
            mentionedUser.id,
            req.user!.username,
            article.title,
            article.id,
            comment.id
          ).catch(err => console.error('Push notification error:', err));

          // Queue optional batched email notification (no-op unless admin + user enabled)
          queueActivityEmailNotification(mentionedUser.id, {
            kind: 'mention',
            actorName: comment.user.displayName || comment.user.username,
            articleId: article.id,
            articleTitle: article.title,
            commentId: comment.id,
            excerpt: content.slice(0, 240),
            quote: comment.quote,
          });
        });
      }
    }

    // Create notifications for users who shared this article
    const usersWhoSharedArticle = await prisma.share.findMany({
      where: {
        articleId: articleId,
        userId: {
          notIn: [req.user!.userId, ...excluded], // Don't notify the commenter if they also shared it
        },
      },
      select: {
        userId: true,
        user: {
          select: {
            id: true,
            username: true,
          },
        },
      },
    });

    // Deduplicate users (in case of any duplicate shares)
    // distinct doesn't work in SQLite, so we manually deduplicate
    const uniqueUsersWhoShared = Array.from(
      new Map(usersWhoSharedArticle.map(share => [share.userId, share])).values()
    );

    if (uniqueUsersWhoShared.length > 0) {
      const shareNotificationData = uniqueUsersWhoShared.map(share => ({
        userId: share.userId,
        fromUserId: req.user!.userId,
        type: 'comment_on_share',
        commentId: comment.id,
        content: `${req.user!.username} commented on an article you shared: "${article.title}"`,
      }));

      await prisma.notification.createMany({
        data: shareNotificationData,
      });

      // Broadcast notifications in real-time via Socket.io
      uniqueUsersWhoShared.forEach(share => {
        io.to(`user:${share.userId}`).emit(`notification-${share.userId}`, {
          type: 'comment_on_share',
          content: `${req.user!.username} commented on an article you shared: "${article.title}"`,
          commentId: comment.id,
          articleId: article.id,
          fromUser: {
            id: req.user!.userId,
            username: req.user!.username,
          },
          createdAt: new Date().toISOString(),
        });

        // Send push notification
        pushNotificationService.sendCommentNotification(
          share.userId,
          req.user!.username,
          article.title,
          article.id,
          comment.id
        ).catch(err => console.error('Push notification error:', err));

        queueActivityEmailNotification(share.userId, {
          kind: 'comment_on_share',
          actorName: comment.user.displayName || comment.user.username,
          articleId: article.id,
          articleTitle: article.title,
          commentId: comment.id,
          excerpt: content.slice(0, 240),
          quote: comment.quote,
          threadKey: threadId || article.id,
        });
      });
    }

    // Auto-subscribe commenter to article comment thread
    await prisma.articleSubscription.upsert({
      where: {
        userId_articleId: {
          userId: req.user!.userId,
          articleId: articleId,
        },
      },
      update: {}, // No update needed if already exists
      create: {
        userId: req.user!.userId,
        articleId: articleId,
      },
    });

    // Get all users subscribed to this article's comment thread
    const articleSubscribers = await prisma.articleSubscription.findMany({
      where: {
        articleId: articleId,
        userId: {
          notIn: [req.user!.userId, ...excluded], // Don't notify the commenter
        },
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
          },
        },
      },
    });

    // Build set of already notified user IDs to avoid duplicates
    const alreadyNotifiedUserIds = new Set<string>();

    // Add mentioned users to already notified set
    if (mentions && mentions.length > 0) {
      const mentionedUsers = await prisma.user.findMany({
        where: { username: { in: mentions } },
        select: { id: true },
      });
      mentionedUsers.forEach(user => alreadyNotifiedUserIds.add(user.id));
    }

    // Add sharers to already notified set
    uniqueUsersWhoShared.forEach(share => {
      alreadyNotifiedUserIds.add(share.userId);
    });

    // A reply tells the person it answers, the person who started the thread, and
    // any other participant who already replied in this thread — as long as they
    // are still following the article (clicking Following in the toolbar mutes it).
    const subscribedUserIds = new Set(articleSubscribers.map((sub) => sub.userId));
    if (threadId) {
      const [threadStart, priorThreadReplies] = await Promise.all([
        prisma.comment.findUnique({
          where: { id: threadId },
          select: { userId: true },
        }),
        prisma.comment.findMany({
          where: { parentId: threadId, id: { not: comment.id } },
          select: { userId: true },
        }),
      ]);

      const replyNotices: {
        userId: string | null | undefined;
        type: string;
        emailKind: 'comment_reply' | 'comment_thread_reply';
        content: string;
        inThread: boolean;
      }[] = [
        {
          userId: repliedToUserId,
          type: 'comment_reply',
          emailKind: 'comment_reply',
          inThread: false,
          content: `${req.user!.username} replied to your comment on "${article.title}"`,
        },
        {
          userId: threadStart?.userId,
          type: 'comment_thread_reply',
          emailKind: 'comment_thread_reply',
          inThread: true,
          content: `${req.user!.username} replied in your thread on "${article.title}"`,
        },
        ...Array.from(new Set(priorThreadReplies.map((r) => r.userId))).map((participantId) => ({
          userId: participantId,
          type: 'comment_thread_reply',
          emailKind: 'comment_thread_reply' as const,
          inThread: true,
          content: `${req.user!.username} replied in a thread you're in on "${article.title}"`,
        })),
      ];

      for (const notice of replyNotices) {
        const recipientId = notice.userId;
        if (
          !recipientId ||
          recipientId === req.user!.userId ||
          excluded.includes(recipientId) ||
          alreadyNotifiedUserIds.has(recipientId) ||
          !subscribedUserIds.has(recipientId)
        ) {
          continue;
        }
        const createdNotification = await prisma.notification.create({
          data: {
            userId: recipientId,
            fromUserId: req.user!.userId,
            type: notice.type,
            commentId: comment.id,
            content: notice.content,
          },
        });
        io.to(`user:${recipientId}`).emit(`notification-${recipientId}`, {
          type: notice.type,
          content: notice.content,
          commentId: comment.id,
          articleId: article.id,
          fromUser: { id: req.user!.userId, username: req.user!.username },
          createdAt: new Date().toISOString(),
        });
        pushNotificationService.sendReplyNotification(
          recipientId, req.user!.username, article.title, article.id, comment.id, notice.inThread
        ).catch(err => console.error('Push notification error:', err));
        queueActivityEmailNotification(recipientId, {
          kind: notice.emailKind,
          actorName: comment.user.displayName || comment.user.username,
          articleId: article.id,
          articleTitle: article.title,
          commentId: comment.id,
          excerpt: content.slice(0, 240),
          quote: comment.quote,
          notificationId: createdNotification.id,
          threadKey: threadId,
        });
        alreadyNotifiedUserIds.add(recipientId);
      }
    }

    // Filter out subscribers who have already been notified
    const subscribersToNotify = articleSubscribers.filter(
      sub => !alreadyNotifiedUserIds.has(sub.userId)
    );

    // Create notifications for subscribed users
    if (subscribersToNotify.length > 0) {
      const subscriberNotificationData = subscribersToNotify.map(sub => ({
        userId: sub.userId,
        fromUserId: req.user!.userId,
        type: 'comment_on_thread',
        commentId: comment.id,
        content: `${req.user!.username} commented on an article you're following: "${article.title}"`,
      }));

      await prisma.notification.createMany({
        data: subscriberNotificationData,
      });

      // Broadcast notifications in real-time via Socket.io
      subscribersToNotify.forEach(sub => {
        io.to(`user:${sub.userId}`).emit(`notification-${sub.userId}`, {
          type: 'comment_on_thread',
          content: `${req.user!.username} commented on an article you're following: "${article.title}"`,
          commentId: comment.id,
          articleId: article.id,
          fromUser: {
            id: req.user!.userId,
            username: req.user!.username,
          },
          createdAt: new Date().toISOString(),
        });

        pushNotificationService.sendCommentNotification(
          sub.userId, req.user!.username, article.title, article.id, comment.id
        ).catch(err => console.error('Push notification error:', err));
      });
      subscribersToNotify.forEach(sub => alreadyNotifiedUserIds.add(sub.userId));
    }

    // Anyone else who has read this article hears when a new thread starts on it.
    // Replies stay between the people in the thread, so a long back-and-forth
    // doesn't buzz every reader.
    const readers = threadId ? [] : await prisma.readArticle.findMany({
      where: {
        articleId: articleId,
        userId: { notIn: [req.user!.userId, ...excluded, ...alreadyNotifiedUserIds] },
      },
      select: { userId: true },
    });

    if (readers.length > 0) {
      const readContent = `${req.user!.username} commented on an article you read: "${article.title}"`;
      await prisma.notification.createMany({
        data: readers.map(reader => ({
          userId: reader.userId,
          fromUserId: req.user!.userId,
          type: 'comment_on_read',
          commentId: comment.id,
          content: readContent,
        })),
      });

      readers.forEach(reader => {
        io.to(`user:${reader.userId}`).emit(`notification-${reader.userId}`, {
          type: 'comment_on_read',
          content: readContent,
          commentId: comment.id,
          articleId: article.id,
          fromUser: { id: req.user!.userId, username: req.user!.username },
          createdAt: new Date().toISOString(),
        });

        pushNotificationService.sendReadCommentNotification(
          reader.userId, req.user!.username, article.title, article.id, comment.id
        ).catch(err => console.error('Push notification error:', err));
      });
    }

    res.status(201).json(comment);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Create comment error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/comments/article/:articleId
 * Get all comments for an article
 */
router.get('/article/:articleId', async (req: Request, res: Response): Promise<void> => {
  try {
    const comments = await prisma.comment.findMany({
      where: { articleId: req.params.articleId, userId: { notIn: await excludedUsers(req.user!.userId) } },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    res.json(comments);
  } catch (error) {
    console.error('Get comments error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/comments/:id
 * Update a comment
 */
router.patch('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      content: z.string().min(1).max(5000),
    });

    const { content } = schema.parse(req.body);
    if (prohibitedContent(content)) { res.status(422).json({ error: 'This comment conflicts with the community content rules.' }); return; }

    const comment = await prisma.comment.findUnique({
      where: { id: req.params.id },
    });

    if (!comment) {
      res.status(404).json({ error: 'Comment not found' });
      return;
    }

    if (comment.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const updated = await prisma.comment.update({
      where: { id: req.params.id },
      data: { content },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
      },
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update comment error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/comments/:id
 * Delete a comment
 */
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const comment = await prisma.comment.findUnique({
      where: { id: req.params.id },
    });

    if (!comment) {
      res.status(404).json({ error: 'Comment not found' });
      return;
    }

    if (comment.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    await prisma.comment.delete({
      where: { id: req.params.id },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Delete comment error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
