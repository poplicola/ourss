import { prohibitedContent } from '../services/contentPolicy';
import { excludedUsers } from '../services/moderationService';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { Feed } from 'feed';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { authenticate, optionalAuth } from '../middleware/auth';
import { io } from '../index';
import { postShareToMastodon } from '../services/mastodonService';
import { clipExternalLink, LinkClipError } from '../services/linkClipService';
import {
  getFriendsSinceLastVisit,
  markFriendsVisited,
} from '../services/friendsRecapService';

const router = Router();

/**
 * GET /api/social/public-shares
 * Get public shares (no authentication required)
 */
router.get('/public-shares', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      limit: z.string().transform(val => parseInt(val, 10)).prefault('20'),
      offset: z.string().transform(val => parseInt(val, 10)).prefault('0'),
    });

    const params = schema.parse(req.query);
    const limit = Math.min(params.limit, 50);
    const offset = params.offset;

    const shares = await prisma.share.findMany({
      where: {
        isPublic: true,
        user: { suspended: false },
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
        article: {
          include: {
            feed: {
              select: {
                id: true,
                title: true,
                siteUrl: true,
              },
            },
            _count: {
              select: {
                comments: true,
                shares: true,
                likes: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset,
    });

    // Get total count for pagination
    const total = await prisma.share.count({
      where: { isPublic: true, user: { suspended: false } },
    });

    res.json({
      shares,
      pagination: {
        total,
        limit,
        offset,
        hasMore: offset + shares.length < total,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get public shares error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/u/:username
 * Get public user profile (no authentication required)
 */
router.get('/u/:username', async (req: Request, res: Response): Promise<void> => {
  try {
    const { username } = req.params;

    const user = await prisma.user.findUnique({
      where: { username, suspended: false },
      select: {
        id: true,
        username: true,
        displayName: true,
        bio: true,
        avatar: true,
        createdAt: true,
      },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // Get user's public shares
    const shares = await prisma.share.findMany({
      where: {
        userId: user.id,
        isPublic: true,
        user: { suspended: false },
      },
      include: {
        article: {
          include: {
            feed: {
              select: {
                id: true,
                title: true,
                siteUrl: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    // Get counts
    const totalShares = await prisma.share.count({
      where: { userId: user.id, isPublic: true },
    });

    res.json({
      user,
      shares,
      stats: {
        publicShares: totalShares,
      },
      feedUrl: `/api/social/u/${username}/feed.xml`,
    });
  } catch (error) {
    console.error('Get public user profile error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/u/:username/feed.xml
 * Get user's public shares as RSS feed (no authentication required)
 */
router.get('/u/:username/feed.xml', async (req: Request, res: Response): Promise<void> => {
  try {
    const { username } = req.params;
    const baseUrl = process.env.BASE_URL || `${req.protocol}://${req.get('host')}`;

    const user = await prisma.user.findUnique({
      where: { username, suspended: false },
      select: {
        id: true,
        username: true,
        displayName: true,
        bio: true,
        avatar: true,
      },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // Get user's public shares
    const shares = await prisma.share.findMany({
      where: {
        userId: user.id,
        isPublic: true,
        user: { suspended: false },
      },
      include: {
        article: {
          include: {
            feed: {
              select: {
                title: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const displayName = user.displayName || user.username;
    const feed = new Feed({
      title: `${displayName}'s Shares`,
      description: user.bio || `Public shares from ${displayName} on OuRSS`,
      id: `${baseUrl}/u/${user.username}`,
      link: `${baseUrl}/u/${user.username}`,
      language: 'en',
      image: user.avatar || undefined,
      favicon: `${baseUrl}/favicon.ico`,
      copyright: `All rights reserved ${new Date().getFullYear()}, ${displayName}`,
      updated: shares.length > 0 ? new Date(shares[0].createdAt) : new Date(),
      feedLinks: {
        rss2: `${baseUrl}/api/social/u/${user.username}/feed.xml`,
      },
      author: {
        name: displayName,
        link: `${baseUrl}/u/${user.username}`,
      },
    });

    shares.forEach((share) => {
      const article = share.article;
      feed.addItem({
        title: article.title,
        id: article.url || article.id,
        link: article.url || `${baseUrl}/post/${article.id}`,
        description: share.note || article.excerpt || '',
        content: share.note
          ? `<p><strong>${displayName} says:</strong> ${share.note}</p><hr/>${article.excerpt || ''}`
          : article.excerpt || '',
        author: [{ name: displayName }],
        date: new Date(share.createdAt),
        image: article.imageUrl || undefined,
      });
    });

    res.type('application/rss+xml');
    res.send(feed.rss2());
  } catch (error) {
    console.error('Get user RSS feed error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/public-users
 * Get all users on the instance with public shares (no authentication required)
 */
router.get('/public-users', async (_req: Request, res: Response): Promise<void> => {
  try {
    // Get users who have at least one public share
    const usersWithPublicShares = await prisma.user.findMany({
      where: {
        shares: {
          some: {
            isPublic: true,
        user: { suspended: false },
          },
        },
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatar: true,
        bio: true,
        _count: {
          select: {
            shares: {
              where: { isPublic: true, user: { suspended: false } },
            },
          },
        },
      },
      orderBy: {
        shares: {
          _count: 'desc',
        },
      },
      take: 20,
    });

    res.json({
      users: usersWithPublicShares.map(user => ({
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatar: user.avatar,
        bio: user.bio,
        publicShareCount: user._count.shares,
      })),
    });
  } catch (error) {
    console.error('Get public users error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/s/:id
 * Fetch an individual share permalink.
 * - Public shares (`isPublic: true`) are readable by anyone (no private comments or full copyrighted body).
 * - Community-only shares (`isPublic: false`) require an authenticated non-blocked member;
 *   logged-out visitors get 403 MEMBERS_ONLY without leaking title, note, author, or URL.
 */
router.get('/s/:id', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const share = await prisma.share.findUnique({
      where: { id: req.params.id },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
            suspended: true,
          },
        },
        article: {
          select: {
            id: true,
            title: true,
            url: true,
            excerpt: true,
            author: true,
            imageUrl: true,
            publishedAt: true,
            feed: {
              select: {
                id: true,
                title: true,
                url: true,
                siteUrl: true,
              },
            },
          },
        },
      },
    });

    if (!share || share.user.suspended) {
      res.status(404).json({ error: 'Share not found' });
      return;
    }

    if (req.user) {
      const excluded = await excludedUsers(req.user.userId);
      if (excluded.includes(share.userId)) {
        res.status(404).json({ error: 'Share not found' });
        return;
      }
    } else if (!share.isPublic) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).json({
        error: 'This share is only visible to members of this community.',
        code: 'MEMBERS_ONLY',
      });
      return;
    }

    if (!share.isPublic) {
      res.setHeader('Cache-Control', 'no-store');
    }

    res.json({
      id: share.id,
      note: share.note,
      isPublic: share.isPublic,
      createdAt: share.createdAt,
      user: {
        id: share.user.id,
        username: share.user.username,
        displayName: share.user.displayName,
        avatar: share.user.avatar,
      },
      article: share.article,
    });
  } catch (error) {
    console.error('Get share permalink error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// All routes below require authentication
router.use(authenticate);

async function createShareWithEffects(params: {
  userId: string;
  username: string;
  article: { id: string; title: string; url: string };
  note?: string;
  isPublic: boolean;
  mentions?: string[];
  excluded: string[];
}) {
  const { userId, username, article, note, isPublic, mentions, excluded } = params;

  const share = await prisma.share.create({
    data: {
      userId,
      articleId: article.id,
      note,
      isPublic,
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
      article: {
        include: {
          feed: {
            select: {
              id: true,
              title: true,
              url: true,
              siteUrl: true,
            },
          },
        },
      },
    },
  });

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
        fromUserId: userId,
        type: 'share_mention',
        shareId: share.id,
        content: `${username} mentioned you in a share: "${article.title}"`,
      }));

      await prisma.notification.createMany({
        data: notificationData,
      });

      // Broadcast notifications in real-time via Socket.io
      mentionedUsers.forEach(mentionedUser => {
        io.to(`user:${mentionedUser.id}`).emit(`notification-${mentionedUser.id}`, {
          type: 'share_mention',
          content: `${username} mentioned you in a share: "${article.title}"`,
          shareId: share.id,
          fromUser: {
            id: userId,
            username,
          },
          createdAt: new Date().toISOString(),
        });
      });
    }
  }

  // Auto-post to Mastodon if user has it connected and enabled
  if (isPublic) {
    const userWithMastodon = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        mastodonInstance: true,
        mastodonAccessToken: true,
        mastodonAutoPost: true,
      },
    });

    if (userWithMastodon?.mastodonAutoPost && userWithMastodon?.mastodonInstance && userWithMastodon?.mastodonAccessToken) {
      // Fire-and-forget: don't block the response
      postShareToMastodon(
        {
          mastodonInstance: userWithMastodon.mastodonInstance,
          mastodonAccessToken: userWithMastodon.mastodonAccessToken,
        },
        { title: article.title, url: article.url },
        note
      ).then(result => {
        if (result) {
          console.log(`Posted share to Mastodon: ${result.url}`);
        }
      }).catch(err => {
        console.error('Failed to post share to Mastodon:', err);
      });
    }
  }

  return share;
}

/**
 * POST /api/social/share
 * Share an article
 */
router.post('/share', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      articleId: z.string().uuid(),
      note: z.string().max(1000).optional(),
      isPublic: z.boolean().default(false),
      mentions: z.array(z.string()).optional(),
    });

    const { articleId, note, isPublic, mentions } = schema.parse(req.body);
    if (prohibitedContent(note || '')) { res.status(422).json({ error: 'This share conflicts with the community content rules.' }); return; }
    const excluded = await excludedUsers(req.user!.userId);

    // Verify article exists
    const article = await prisma.article.findUnique({
      where: { id: articleId },
      include: {
        feed: {
          select: {
            title: true,
          },
        },
      },
    });

    if (!article) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    if (prohibitedContent(`${article.title} ${article.excerpt || ''} ${article.content || ''}`)) { res.status(422).json({ error: 'This article conflicts with the community content rules.' }); return; }

    // Check if user has already shared this article
    const existingShare = await prisma.share.findUnique({
      where: {
        userId_articleId: {
          userId: req.user!.userId,
          articleId,
        },
      },
    });

    if (existingShare) {
      res.status(400).json({ error: 'You have already shared this article' });
      return;
    }

    const share = await createShareWithEffects({
      userId: req.user!.userId,
      username: req.user!.username,
      article,
      note,
      isPublic,
      mentions,
      excluded,
    });

    res.status(201).json(share);
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error('Share validation error:', JSON.stringify(error.issues, null, 2));
      console.error('Request body:', JSON.stringify(req.body, null, 2));
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Share article error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/social/share-link
 * Clip a single external web page (with or without RSS) and share it to Friends.
 * Enforces the "no posts without a page" rule: a valid public HTTP(S) URL is required.
 */
router.post('/share-link', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      url: z.string().trim().min(1, 'A web link is required').max(2048),
      note: z.string().trim().max(1000).optional(),
      isPublic: z.boolean().default(false),
      mentions: z.array(z.string()).optional(),
      fallbackTitle: z.string().trim().max(300).optional(),
      fallbackExcerpt: z.string().trim().max(1000).optional(),
    });

    const { url, note, isPublic, mentions, fallbackTitle, fallbackExcerpt } = schema.parse(req.body);
    const cleanNote = note || undefined;
    if (prohibitedContent(cleanNote || '')) {
      res.status(422).json({ error: 'This share conflicts with the community content rules.' });
      return;
    }

    const userId = req.user!.userId;
    const excluded = await excludedUsers(userId);
    const clipped = await clipExternalLink(userId, url, { fallbackTitle, fallbackExcerpt });

    // The unique user/article constraint also covers simultaneous submissions.
    let share;
    try {
      share = await createShareWithEffects({
        userId,
        username: req.user!.username,
        article: clipped.article,
        note: cleanNote,
        isPublic,
        mentions,
        excluded,
      });
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'P2002')) throw error;
      const existing = await prisma.share.findUnique({
        where: { userId_articleId: { userId, articleId: clipped.article.id } },
        select: { id: true, articleId: true },
      });
      if (!existing) throw error;
      res.status(409).json({
        error: 'You have already shared this link',
        shareId: existing.id,
        articleId: existing.articleId,
      });
      return;
    }

    res.status(201).json({
      ...share,
      clipped: {
        created: clipped.created,
        domain: clipped.domain,
        hasRss: clipped.hasRss,
        feedUrl: clipped.feedUrl,
        feedTitle: clipped.feedTitle,
        isInteractiveApp: clipped.isInteractiveApp,
        readerUnavailable: clipped.readerUnavailable,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: error.issues[0]?.message || 'Validation failed', details: error.issues });
      return;
    }
    if (error instanceof LinkClipError) {
      res.status(error.statusCode).json({
        error: error.message,
        code: error.code,
        ...(error.upstreamStatus ? { upstreamStatus: error.upstreamStatus } : {}),
      });
      return;
    }
    console.error('Share link error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/shares
 * Get shared articles from all users on the instance
 * Private shares (isPublic: false) are visible to all instance members
 * Public shares (isPublic: true) are visible to all and included in RSS feed
 */
router.get('/shares', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      limit: z.string().transform(val => parseInt(val, 10)).prefault('50'),
      offset: z.string().transform(val => parseInt(val, 10)).prefault('0'),
    });

    const params = schema.parse(req.query);

    // Community feed respects reciprocal blocks and suspended accounts.
    const shares = await prisma.share.findMany({
      where: { userId: { notIn: await excludedUsers(req.user!.userId) } },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
        article: {
          include: {
            feed: {
              select: {
                id: true,
                title: true,
                url: true,
                siteUrl: true,
              },
            },
            likes: {
              where: { userId: req.user!.userId },
              select: { likedAt: true },
            },
            _count: {
              select: {
                comments: true,
                shares: true,
                likes: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(params.limit, 100),
      skip: params.offset,
    });

    // Transform shares to add isLiked property
    const sharesWithLikedStatus = shares.map(share => ({
      ...share,
      article: {
        ...share.article,
        isLiked: share.article.likes.length > 0,
        likes: undefined,
      },
    }));

    res.json(sharesWithLikedStatus);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get shares error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/conversations
 * The Friends feed: one row per article that anyone here has shared or
 * commented on, most recent activity first. Each row carries the latest share
 * or comment so the feed can say who did what.
 */
router.get('/conversations', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      limit: z.string().transform(val => parseInt(val, 10)).prefault('50'),
      offset: z.string().transform(val => parseInt(val, 10)).prefault('0'),
      view: z.enum(['all', 'discussions', 'shares']).optional(),
    });
    const params = schema.parse(req.query);
    const userId = req.user!.userId;
    const view = params.view || 'all';

    // Community feed respects reciprocal blocks and suspended accounts.
    const excluded = await excludedUsers(userId);
    // The empty string keeps the list non-empty; no user has that id.
    const excludedList = Prisma.join([...excluded, '']);
    const limit = Math.min(params.limit, 100);

    const rows = view === 'discussions'
      ? await prisma.$queryRaw<Array<{ articleId: string }>>`
          SELECT articleId, MAX(createdAt) AS lastAt
          FROM comments
          WHERE userId NOT IN (${excludedList})
          GROUP BY articleId
          ORDER BY lastAt DESC
          LIMIT ${limit} OFFSET ${params.offset}
        `
      : view === 'shares'
        ? await prisma.$queryRaw<Array<{ articleId: string }>>`
            SELECT articleId, MAX(createdAt) AS lastAt
            FROM shares
            WHERE userId NOT IN (${excludedList})
            GROUP BY articleId
            ORDER BY lastAt DESC
            LIMIT ${limit} OFFSET ${params.offset}
          `
        : await prisma.$queryRaw<Array<{ articleId: string }>>`
            SELECT articleId, MAX(at) AS lastAt FROM (
              SELECT articleId, createdAt AS at FROM shares WHERE userId NOT IN (${excludedList})
              UNION ALL
              SELECT articleId, createdAt AS at FROM comments WHERE userId NOT IN (${excludedList})
            )
            GROUP BY articleId
            ORDER BY lastAt DESC
            LIMIT ${limit} OFFSET ${params.offset}
          `;
    const articleIds = rows.map(row => row.articleId);
    if (articleIds.length === 0) { res.json([]); return; }

    const person = { select: { id: true, username: true, displayName: true, avatar: true } };
    const [articles, shares, comments] = await Promise.all([
      prisma.article.findMany({
        where: { id: { in: articleIds } },
        include: {
          feed: { select: { id: true, title: true, url: true, siteUrl: true } },
          likes: { where: { userId }, select: { likedAt: true } },
          _count: { select: { comments: true, shares: true, likes: true } },
        },
      }),
      prisma.share.findMany({
        where: { articleId: { in: articleIds }, userId: { notIn: excluded } },
        include: { user: person },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.comment.findMany({
        where: { articleId: { in: articleIds }, userId: { notIn: excluded } },
        select: { id: true, articleId: true, content: true, quote: true, createdAt: true, user: person, parentId: true, parent: { select: { quote: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const articleById = new Map(articles.map(article => [article.id, article]));
    const conversations = articleIds.flatMap(articleId => {
      const article = articleById.get(articleId);
      if (!article) return [];
      const articleShares = shares.filter(item => item.articleId === articleId);
      const articleComments = comments.filter(item => item.articleId === articleId);
      // Both lists are newest first, so the first match is the latest.
      const share = articleShares[0];
      const comment = articleComments[0];
      const commentIsLatest = comment && (!share || comment.createdAt > share.createdAt);
      const latest = commentIsLatest
        ? {
            kind: 'comment' as const, id: comment.id, at: comment.createdAt, user: comment.user, text: comment.content,
            // A reply shows the passage its thread is about.
            quote: comment.quote ?? comment.parent?.quote ?? null,
            isReply: comment.parentId !== null,
          }
        : share
          ? { kind: 'share' as const, id: share.id, at: share.createdAt, user: share.user, text: share.note, quote: null, isPublic: share.isPublic }
          : null;
      if (!latest) return [];
      const myShare = articleShares.find(item => item.userId === userId) ?? null;
      const primaryShare = myShare ?? share ?? null;

      // Unique participants (commenters first so active voices lead, then sharers)
      const participantMap = new Map<string, { id: string; username: string; displayName: string | null; avatar: string | null }>();
      for (const c of articleComments) {
        if (!participantMap.has(c.user.id)) participantMap.set(c.user.id, c.user);
      }
      for (const s of articleShares) {
        if (!participantMap.has(s.user.id)) participantMap.set(s.user.id, s.user);
      }
      const participants = Array.from(participantMap.values()).slice(0, 5);
      const recentComments = articleComments.slice(0, 2).map(c => ({
        id: c.id,
        content: c.content.slice(0, 180),
        quote: c.quote ?? c.parent?.quote ?? null,
        createdAt: c.createdAt,
        isReply: c.parentId !== null,
        user: c.user,
      }));

      return [{
        article: { ...article, isLiked: article.likes.length > 0, likes: undefined },
        latest,
        // Conversation richness so the UI can bubble up active threads
        commentCount: articleComments.length,
        lastCommentAt: comment?.createdAt ?? null,
        participants,
        recentComments,
        // The viewer's own share, if any, so the feed can offer to remove it or toggle visibility.
        myShareId: myShare?.id ?? null,
        myShareIsPublic: myShare?.isPublic ?? false,
        // Canonical share id for copying a /s/<id> permalink (prefers the viewer's own share).
        shareId: primaryShare?.id ?? null,
        shareIsPublic: primaryShare?.isPublic ?? false,
      }];
    });

    res.json(conversations);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get conversations error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/social/share/:id
 * Update a share's visibility (e.g. flip a community share to public so its /s/:id link works for anyone).
 */
router.patch('/share/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      isPublic: z.boolean(),
    });
    const { isPublic } = schema.parse(req.body);

    const share = await prisma.share.findUnique({
      where: { id: req.params.id },
    });

    if (!share) {
      res.status(404).json({ error: 'Share not found' });
      return;
    }

    if (share.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const updated = await prisma.share.update({
      where: { id: share.id },
      data: { isPublic },
      select: { id: true, isPublic: true, articleId: true, note: true, createdAt: true },
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update share error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/social/share/:id
 * Delete a share
 */
router.delete('/share/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const share = await prisma.share.findUnique({
      where: { id: req.params.id },
    });

    if (!share) {
      res.status(404).json({ error: 'Share not found' });
      return;
    }

    if (share.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    await prisma.share.delete({
      where: { id: req.params.id },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Delete share error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/social/follow/:userId
 * Follow a user
 */
router.post('/follow/:userId', async (req: Request, res: Response): Promise<void> => {
  try {
    if (req.params.userId === req.user!.userId) {
      res.status(400).json({ error: 'Cannot follow yourself' });
      return;
    }

    if ((await excludedUsers(req.user!.userId)).includes(req.params.userId)) {
      res.status(403).json({ error: 'This interaction is unavailable' }); return;
    }
    // Verify user exists
    const userToFollow = await prisma.user.findUnique({
      where: { id: req.params.userId },
    });

    if (!userToFollow) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // Create friendship
    await prisma.friendship.upsert({
      where: {
        followerId_followingId: {
          followerId: req.user!.userId,
          followingId: req.params.userId,
        },
      },
      create: {
        followerId: req.user!.userId,
        followingId: req.params.userId,
      },
      update: {},
    });

    res.status(204).send();
  } catch (error) {
    console.error('Follow user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/social/follow/:userId
 * Unfollow a user
 */
router.delete('/follow/:userId', async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.friendship.deleteMany({
      where: {
        followerId: req.user!.userId,
        followingId: req.params.userId,
      },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Unfollow user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/following
 * Get list of users you follow
 */
router.get('/following', async (req: Request, res: Response): Promise<void> => {
  try {
    const following = await prisma.friendship.findMany({
      where: { followerId: req.user!.userId },
      include: {
        following: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
            bio: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(following.map((f: any) => f.following));
  } catch (error) {
    console.error('Get following error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/followers
 * Get list of your followers
 */
router.get('/followers', async (req: Request, res: Response): Promise<void> => {
  try {
    const followers = await prisma.friendship.findMany({
      where: { followingId: req.user!.userId },
      include: {
        follower: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
            bio: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(followers.map((f: any) => f.follower));
  } catch (error) {
    console.error('Get followers error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/users
 * Get all users with following status
 */
router.get('/users', async (req: Request, res: Response): Promise<void> => {
  try {
    // Calculate date 7 days ago
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    // Get all users except current user
    const users = await prisma.user.findMany({
      where: {
        id: { notIn: [req.user!.userId, ...await excludedUsers(req.user!.userId)] },
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatar: true,
        bio: true,
        _count: {
          select: {
            followers: true,
            following: true,
            shares: true,
            comments: {
              where: {
                createdAt: {
                  gte: sevenDaysAgo,
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Get current user's following list to determine if following each user
    const following = await prisma.friendship.findMany({
      where: { followerId: req.user!.userId },
      select: { followingId: true },
    });

    const followingIds = new Set(following.map(f => f.followingId));

    // Add isFollowing flag to each user
    const usersWithFollowStatus = users.map(user => ({
      ...user,
      isFollowing: followingIds.has(user.id),
    }));

    res.json(usersWithFollowStatus);
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/users/:userId/shares
 * Get shares by a specific user
 */
router.get('/users/:userId/shares', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      limit: z.string().transform(val => parseInt(val, 10)).prefault('50'),
      offset: z.string().transform(val => parseInt(val, 10)).prefault('0'),
    });

    const params = schema.parse(req.query);

    // Verify user exists
    const user = await prisma.user.findUnique({
      where: { id: req.params.userId },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatar: true,
        bio: true,
      },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    if ((await excludedUsers(req.user!.userId)).includes(req.params.userId)) {
      res.status(404).json({ error: 'User unavailable' }); return;
    }
    // Get shares by this user
    // Note: All shares are visible to all logged-in users on this instance.
    // The isPublic field is only used for external features (RSS feeds, etc.)
    const shares = await prisma.share.findMany({
      where: {
        userId: req.params.userId,
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
            bio: true,
          },
        },
        article: {
          include: {
            feed: {
              select: {
                id: true,
                title: true,
                url: true,
                siteUrl: true,
              },
            },
            likes: {
              where: { userId: req.user!.userId },
              select: { likedAt: true },
            },
            _count: {
              select: {
                comments: true,
                shares: true,
                likes: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(params.limit, 100),
      skip: params.offset,
    });

    // Transform shares to add isLiked property
    const sharesWithLikedStatus = shares.map(share => ({
      ...share,
      article: {
        ...share.article,
        isLiked: share.article.likes.length > 0,
        likes: undefined,
      },
    }));

    res.json({ user, shares: sharesWithLikedStatus });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get user shares error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/users/search
 * Search for users
 */
router.get('/users/search', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      q: z.string().min(1),
      limit: z.string().transform(val => parseInt(val, 10)).prefault('20'),
    });

    const params = schema.parse(req.query);

    const users = await prisma.user.findMany({
      where: {
        id: { notIn: await excludedUsers(req.user!.userId) },
        OR: [
          { username: { contains: params.q } },
          { displayName: { contains: params.q } },
        ],
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatar: true,
        bio: true,
        _count: {
          select: {
            followers: true,
            following: true,
          },
        },
      },
      take: Math.min(params.limit, 50),
    });

    res.json(users);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Search users error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/social/since-last-visit
 * Calm catch-up highlights since the member's previous Friends visit.
 */
router.get('/since-last-visit', async (req: Request, res: Response): Promise<void> => {
  try {
    const recap = await getFriendsSinceLastVisit(req.user!.userId);
    res.json(recap);
  } catch (error) {
    console.error('Since-last-visit recap error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/social/mark-friends-visited
 * Records the member's current Friends visit timestamp.
 */
router.post('/mark-friends-visited', async (req: Request, res: Response): Promise<void> => {
  try {
    const lastVisitAt = await markFriendsVisited(req.user!.userId);
    res.json({ lastVisitAt });
  } catch (error) {
    console.error('Mark friends visited error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
