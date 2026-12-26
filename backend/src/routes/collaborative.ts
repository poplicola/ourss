import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { excludedUsers } from '../services/moderationService';
import { prohibitedContent } from '../services/contentPolicy';
import { io } from '../index';

const router = Router();

/**
 * GET /api/collaborative/public-posts
 * Get public collaborative posts (no authentication required)
 */
router.get('/public-posts', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      limit: z.string().transform(val => parseInt(val, 10)).prefault('10'),
      offset: z.string().transform(val => parseInt(val, 10)).prefault('0'),
    });

    const params = schema.parse(req.query);
    const limit = Math.min(params.limit, 20);
    const offset = params.offset;

    const posts = await prisma.collaborativePost.findMany({
      where: {
        isPublic: true,
        status: 'published',
        authors: { none: { user: { suspended: true } } },
        sections: { none: { author: { suspended: true } } },
      },
      include: {
        triggerArticle: {
          select: {
            id: true,
            title: true,
            url: true,
            excerpt: true,
            imageUrl: true,
            feed: {
              select: {
                id: true,
                title: true,
              },
            },
          },
        },
        authors: {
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
          orderBy: { joinedAt: 'asc' },
        },
        sections: {
          select: {
            id: true,
            authorId: true,
            order: true,
          },
          orderBy: { order: 'asc' },
        },
      },
      orderBy: { publishedAt: 'desc' },
      take: limit,
      skip: offset,
    });

    // Get total count for pagination
    const total = await prisma.collaborativePost.count({
      where: {
        isPublic: true,
        status: 'published',
        authors: { none: { user: { suspended: true } } },
        sections: { none: { author: { suspended: true } } },
      },
    });

    res.json({
      posts,
      pagination: {
        total,
        limit,
        offset,
        hasMore: offset + posts.length < total,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get public posts error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/collaborative/public-posts/:id
 * Get a single public collaborative post (no authentication required)
 */
router.get('/public-posts/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const post = await prisma.collaborativePost.findFirst({
      where: {
        id,
        isPublic: true,
        status: 'published',
        authors: { none: { user: { suspended: true } } },
        sections: { none: { author: { suspended: true } } },
      },
      include: {
        triggerArticle: {
          select: {
            id: true,
            title: true,
            url: true,
            excerpt: true,
            content: true,
            imageUrl: true,
            publishedAt: true,
            feed: {
              select: {
                id: true,
                title: true,
                siteUrl: true,
              },
            },
          },
        },
        authors: {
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
          },
          orderBy: { joinedAt: 'asc' },
        },
        sections: {
          include: {
            author: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatar: true,
              },
            },
          },
          orderBy: { order: 'asc' },
        },
      },
    });

    if (!post) {
      res.status(404).json({ error: 'Post not found' });
      return;
    }

    res.json(post);
  } catch (error) {
    console.error('Get public post error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// All routes below require authentication
router.use(authenticate);

/**
 * GET /api/collaborative/opportunities
 * Get articles eligible for collaborative posts (3+ unique commenters, 5+ comments)
 */
router.get('/opportunities', async (_req: Request, res: Response): Promise<void> => {
  try {
    // Find recent articles with comments (bounded and without full HTML content)
    const articlesWithComments = await prisma.article.findMany({
      where: {
        comments: {
          some: {}, // Has at least one comment
        },
      },
      orderBy: { publishedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        title: true,
        url: true,
        excerpt: true,
        imageUrl: true,
        publishedAt: true,
        _count: {
          select: { comments: true },
        },
        comments: {
          select: { userId: true },
          distinct: ['userId'],
        },
        feed: {
          select: { title: true },
        },
        collaborativePosts: {
          select: { id: true },
        },
      },
    });

    // Filter for articles meeting threshold
    const opportunities = articlesWithComments
      .filter(article => {
        const uniqueCommenters = new Set(article.comments.map(c => c.userId)).size;
        return uniqueCommenters >= 3;
      })
      .map(article => ({
        id: article.id,
        title: article.title,
        url: article.url,
        excerpt: article.excerpt,
        imageUrl: article.imageUrl,
        publishedAt: article.publishedAt,
        feed: article.feed,
        uniqueCommenters: new Set(article.comments.map(c => c.userId)).size,
        commentCount: article._count.comments,
        hasCollaborativePost: article.collaborativePosts.length > 0,
      }))
      .sort((a, b) => b.commentCount - a.commentCount) // Sort by most comments
      .slice(0, 20); // Limit to top 20

    res.json(opportunities);
  } catch (error) {
    console.error('Get opportunities error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/collaborative/posts
 * Create a new collaborative post
 */
router.post('/posts', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      triggerArticleId: z.string().uuid(),
      title: z.string().min(1).max(500),
      summary: z.string().optional(),
      inviteUserIds: z.array(z.string().uuid()).optional(),
    });

    const { triggerArticleId, title, summary, inviteUserIds } = schema.parse(req.body);

    // Verify article exists
    const article = await prisma.article.findUnique({
      where: { id: triggerArticleId },
    });

    if (!article) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    // Create the collaborative post with the initiator as the first author
    const post = await prisma.collaborativePost.create({
      data: {
        triggerArticleId,
        title,
        summary,
        authors: {
          create: {
            userId: req.user!.userId,
            role: 'initiator',
          },
        },
      },
      include: {
        triggerArticle: {
          select: {
            id: true,
            title: true,
            url: true,
            feed: { select: { title: true } },
          },
        },
        authors: {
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
        },
      },
    });

    // Send notifications to invited users
    if (inviteUserIds && inviteUserIds.length > 0) {
      const invitedUsers = await prisma.user.findMany({
        where: {
          id: { in: inviteUserIds },
        },
        select: {
          id: true,
          username: true,
        },
      });

      const notificationData = invitedUsers.map(user => ({
        userId: user.id,
        fromUserId: req.user!.userId,
        type: 'collab_invitation',
        content: `${req.user!.username} invited you to collaborate on "${title}"`,
      }));

      await prisma.notification.createMany({
        data: notificationData,
      });

      // Broadcast real-time notifications
      invitedUsers.forEach(user => {
        io.to(`user:${user.id}`).emit(`notification-${user.id}`, {
          type: 'collab_invitation',
          content: `${req.user!.username} invited you to collaborate on "${title}"`,
          postId: post.id,
          fromUser: {
            id: req.user!.userId,
            username: req.user!.username,
          },
          createdAt: new Date().toISOString(),
        });
      });
    }

    res.status(201).json(post);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Create collaborative post error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/collaborative/posts
 * List collaborative posts with filtering
 */
router.get('/posts', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      status: z.enum(['draft', 'published', 'all']).optional().default('all'),
      myContributions: z.string().optional().default('false').transform(val => val === 'true'),
    });

    const params = schema.parse(req.query);

    const userId = req.user!.userId;
    const excluded = await excludedUsers(userId);
    const where: any = {};

    if (params.status === 'draft') {
      where.status = 'draft';
      where.authors = { some: { userId } };
    } else if (params.status === 'published') {
      where.status = 'published';
      if (excluded.length > 0) {
        where.authors = { none: { userId: { in: excluded } } };
      }
      if (params.myContributions) {
        where.authors = { some: { userId } };
      }
    } else {
      where.OR = [
        {
          status: 'published',
          ...(excluded.length > 0 ? { authors: { none: { userId: { in: excluded } } } } : {}),
        },
        {
          status: 'draft',
          authors: { some: { userId } },
        },
      ];
      if (params.myContributions) {
        where.authors = { some: { userId } };
      }
    }

    const posts = await prisma.collaborativePost.findMany({
      where,
      include: {
        triggerArticle: {
          select: {
            id: true,
            title: true,
            url: true,
            feed: { select: { title: true } },
          },
        },
        authors: {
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
        },
        _count: {
          select: { sections: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    res.json(posts);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('List collaborative posts error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/collaborative/posts/:id
 * Get a single collaborative post with all sections
 */
router.get('/posts/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const post = await prisma.collaborativePost.findUnique({
      where: { id: req.params.id },
      include: {
        triggerArticle: {
          select: {
            id: true,
            title: true,
            url: true,
            excerpt: true,
            imageUrl: true,
            feed: { select: { title: true } },
          },
        },
        authors: {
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
          orderBy: { joinedAt: 'asc' },
        },
        sections: {
          include: {
            author: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatar: true,
              },
            },
          },
          orderBy: { order: 'asc' },
        },
      },
    });

    if (!post) {
      res.status(404).json({ error: 'Collaborative post not found' });
      return;
    }

    const userId = req.user!.userId;
    const isAuthor = post.authors.some(a => a.userId === userId);
    if (post.status !== 'published' && !isAuthor) {
      res.status(403).json({ error: 'You do not have access to this draft' });
      return;
    }

    const excluded = await excludedUsers(userId);
    if (!isAuthor && post.authors.some(a => excluded.includes(a.userId))) {
      res.status(404).json({ error: 'Collaborative post not found' });
      return;
    }

    res.json(post);
  } catch (error) {
    console.error('Get collaborative post error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/collaborative/posts/:id/join
 * Join a collaborative post as a contributor
 */
router.post('/posts/:id/join', async (req: Request, res: Response): Promise<void> => {
  try {
    const post = await prisma.collaborativePost.findUnique({
      where: { id: req.params.id },
    });

    if (!post) {
      res.status(404).json({ error: 'Collaborative post not found' });
      return;
    }

    if (post.status !== 'draft') {
      res.status(400).json({ error: 'Cannot join a post that has already been published' });
      return;
    }

    // Require the user to have been invited or be participating in the trigger article's discussion
    const [invited, participated] = await Promise.all([
      prisma.notification.findFirst({
        where: { userId: req.user!.userId, type: 'collab_invite', content: { contains: post.title } },
        select: { id: true },
      }),
      post.triggerArticleId
        ? prisma.comment.findFirst({
            where: { articleId: post.triggerArticleId, userId: req.user!.userId },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);
    if (!invited && !participated) {
      res.status(403).json({ error: 'You must be invited or participating in the discussion to join this draft' });
      return;
    }

    // Check if already an author
    const existingAuthor = await prisma.collaborativePostAuthor.findUnique({
      where: {
        postId_userId: {
          postId: post.id,
          userId: req.user!.userId,
        },
      },
    });

    if (existingAuthor) {
      res.status(400).json({ error: 'Already a contributor' });
      return;
    }

    // Add as contributor
    const author = await prisma.collaborativePostAuthor.create({
      data: {
        postId: post.id,
        userId: req.user!.userId,
        role: 'contributor',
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

    // Notify other authors
    const otherAuthors = await prisma.collaborativePostAuthor.findMany({
      where: {
        postId: post.id,
        userId: {
          not: req.user!.userId,
        },
      },
      select: { userId: true },
    });

    if (otherAuthors.length > 0) {
      const notificationData = otherAuthors.map(author => ({
        userId: author.userId,
        fromUserId: req.user!.userId,
        type: 'collab_new_contributor',
        content: `${req.user!.username} joined the collaborative post "${post.title}"`,
      }));

      await prisma.notification.createMany({
        data: notificationData,
      });

      otherAuthors.forEach(author => {
        io.to(`user:${author.userId}`).emit(`notification-${author.userId}`, {
          type: 'collab_new_contributor',
          content: `${req.user!.username} joined the collaborative post "${post.title}"`,
          postId: post.id,
          fromUser: {
            id: req.user!.userId,
            username: req.user!.username,
          },
          createdAt: new Date().toISOString(),
        });
      });
    }

    res.status(201).json(author);
  } catch (error) {
    console.error('Join collaborative post error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/collaborative/posts/:id/sections
 * Add a section to a collaborative post
 */
router.post('/posts/:id/sections', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      content: z.string().min(1).max(50000),
    });

    const { content } = schema.parse(req.body);

    // Verify post exists and user is an author
    const post = await prisma.collaborativePost.findUnique({
      where: { id: req.params.id },
      include: {
        authors: true,
        sections: {
          select: { order: true },
        },
      },
    });

    if (!post) {
      res.status(404).json({ error: 'Collaborative post not found' });
      return;
    }

    if (post.status !== 'draft') {
      res.status(400).json({ error: 'Cannot add sections to a published post' });
      return;
    }

    const isAuthor = post.authors.some(a => a.userId === req.user!.userId);
    if (!isAuthor) {
      res.status(403).json({ error: 'You must be a contributor to add sections' });
      return;
    }

    if (prohibitedContent(content)) {
      res.status(422).json({ error: 'This section conflicts with the community content rules.' });
      return;
    }

    // Calculate next order number
    const maxOrder = post.sections.reduce((max, s) => Math.max(max, s.order), 0);

    // Create section
    const section = await prisma.collaborativePostSection.create({
      data: {
        postId: post.id,
        authorId: req.user!.userId,
        content,
        order: maxOrder + 1,
      },
      include: {
        author: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
      },
    });

    // Notify other authors
    const otherAuthors = post.authors.filter(a => a.userId !== req.user!.userId);
    if (otherAuthors.length > 0) {
      const notificationData = otherAuthors.map(author => ({
        userId: author.userId,
        fromUserId: req.user!.userId,
        type: 'collab_new_section',
        content: `${req.user!.username} added a section to "${post.title}"`,
      }));

      await prisma.notification.createMany({
        data: notificationData,
      });

      otherAuthors.forEach(author => {
        io.to(`user:${author.userId}`).emit(`notification-${author.userId}`, {
          type: 'collab_new_section',
          content: `${req.user!.username} added a section to "${post.title}"`,
          postId: post.id,
          sectionId: section.id,
          fromUser: {
            id: req.user!.userId,
            username: req.user!.username,
          },
          createdAt: new Date().toISOString(),
        });
      });
    }

    res.status(201).json(section);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Create section error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/collaborative/posts/:postId/sections/:sectionId
 * Edit a section (only your own)
 */
router.patch('/posts/:postId/sections/:sectionId', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      content: z.string().min(1).max(50000),
    });

    const { content } = schema.parse(req.body);

    const section = await prisma.collaborativePostSection.findUnique({
      where: { id: req.params.sectionId },
      include: {
        post: true,
      },
    });

    if (!section) {
      res.status(404).json({ error: 'Section not found' });
      return;
    }

    if (section.postId !== req.params.postId) {
      res.status(400).json({ error: 'Section does not belong to this post' });
      return;
    }

    if (section.post.status !== 'draft') {
      res.status(400).json({ error: 'Cannot edit sections of a published post' });
      return;
    }

    if (section.authorId !== req.user!.userId) {
      res.status(403).json({ error: 'You can only edit your own sections' });
      return;
    }

    if (prohibitedContent(content)) {
      res.status(422).json({ error: 'This section conflicts with the community content rules.' });
      return;
    }

    const updated = await prisma.collaborativePostSection.update({
      where: { id: req.params.sectionId },
      data: { content },
      include: {
        author: {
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
    console.error('Update section error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/collaborative/posts/:postId/sections/:sectionId
 * Delete a section (only your own)
 */
router.delete('/posts/:postId/sections/:sectionId', async (req: Request, res: Response): Promise<void> => {
  try {
    const section = await prisma.collaborativePostSection.findUnique({
      where: { id: req.params.sectionId },
      include: {
        post: true,
      },
    });

    if (!section) {
      res.status(404).json({ error: 'Section not found' });
      return;
    }

    if (section.postId !== req.params.postId) {
      res.status(400).json({ error: 'Section does not belong to this post' });
      return;
    }

    if (section.authorId !== req.user!.userId) {
      res.status(403).json({ error: 'You can only delete your own sections' });
      return;
    }

    if (section.post.status !== 'draft') {
      res.status(400).json({ error: 'Cannot delete sections from published post' });
      return;
    }

    await prisma.collaborativePostSection.delete({
      where: { id: req.params.sectionId },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Delete section error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/collaborative/posts/:id/publish
 * Publish a collaborative post (initiator only)
 */
router.patch('/posts/:id/publish', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      isPublic: z.boolean().optional().default(false),
    });

    const { isPublic } = schema.parse(req.body);

    const post = await prisma.collaborativePost.findUnique({
      where: { id: req.params.id },
      include: {
        authors: true,
        sections: true,
      },
    });

    if (!post) {
      res.status(404).json({ error: 'Collaborative post not found' });
      return;
    }

    // Check if user is the initiator
    const initiator = post.authors.find(a => a.role === 'initiator');
    if (!initiator || initiator.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Only the initiator can publish the post' });
      return;
    }

    if (post.status === 'published') {
      res.status(400).json({ error: 'Post is already published' });
      return;
    }

    if (post.sections.length === 0) {
      res.status(400).json({ error: 'Cannot publish post with no sections' });
      return;
    }

    // Publish the post
    const updated = await prisma.collaborativePost.update({
      where: { id: req.params.id },
      data: {
        status: 'published',
        publishedAt: new Date(),
        isPublic,
      },
      include: {
        triggerArticle: {
          select: {
            id: true,
            title: true,
          },
        },
        authors: true,
      },
    });

    // Notify all contributors
    const contributors = updated.authors.filter(a => a.userId !== req.user!.userId);
    if (contributors.length > 0) {
      const notificationData = contributors.map(author => ({
        userId: author.userId,
        fromUserId: req.user!.userId,
        type: 'collab_published',
        content: `"${updated.title}" has been published!`,
      }));

      await prisma.notification.createMany({
        data: notificationData,
      });

      contributors.forEach(author => {
        io.to(`user:${author.userId}`).emit(`notification-${author.userId}`, {
          type: 'collab_published',
          content: `"${updated.title}" has been published!`,
          postId: updated.id,
          fromUser: {
            id: req.user!.userId,
            username: req.user!.username,
          },
          createdAt: new Date().toISOString(),
        });
      });
    }

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Publish post error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
