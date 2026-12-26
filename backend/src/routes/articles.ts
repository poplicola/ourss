import { excludedUsers } from '../services/moderationService';
import { queryArticlesFts } from '../services/searchService';
import { buildSafeFtsQuery } from '../utils/queryParser';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { resetArticleEmailCooldown } from '../services/lifecycleEmailService';

const router = Router();

// All routes require authentication
router.use(authenticate);

export async function canAccessArticle(userId: string, articleId: string): Promise<'ok' | 'not-found' | 'forbidden'> {
  const article = await prisma.article.findUnique({
    where: { id: articleId },
    select: { id: true, feedId: true },
  });
  if (!article) return 'not-found';

  const subscription = await prisma.subscription.findUnique({
    where: { userId_feedId: { userId, feedId: article.feedId } },
    select: { id: true },
  });
  if (subscription) return 'ok';

  const excluded = await excludedUsers(userId);
  const [shared, discussed] = await Promise.all([
    prisma.share.findFirst({ where: { articleId, userId: { notIn: excluded } }, select: { id: true } }),
    prisma.comment.findFirst({ where: { articleId, userId: { notIn: excluded } }, select: { id: true } }),
  ]);
  return shared || discussed ? 'ok' : 'forbidden';
}

/** Explicit desired state is safe to replay after a lost response. */
router.put('/:id/state', async (req: Request, res: Response): Promise<void> => {
  try {
    // `starred` is accepted and ignored: stars were removed, but shipped clients still send it.
    const state = z.object({ read: z.boolean().optional(), starred: z.boolean().optional(), liked: z.boolean().optional() })
      .strict().refine(value => Object.keys(value).length > 0).parse(req.body);
    const articleId = req.params.id;
    const userId = req.user!.userId;
    const access = await canAccessArticle(userId, articleId);
    if (access === 'not-found') { res.status(404).json({ error: 'Article not found' }); return; }
    if (access === 'forbidden') { res.status(403).json({ error: 'No access to this article' }); return; }
    await prisma.$transaction(async tx => {
      if (state.read !== undefined) {
        if (state.read) await tx.readArticle.upsert({ where: { userId_articleId: { userId, articleId } }, create: { userId, articleId }, update: {} });
        else await tx.readArticle.deleteMany({ where: { userId, articleId } });
      }
      if (state.liked !== undefined) {
        if (state.liked) await tx.like.upsert({ where: { userId_articleId: { userId, articleId } }, create: { userId, articleId }, update: {} });
        else await tx.like.deleteMany({ where: { userId, articleId } });
      }
    });
    res.status(204).send();
  } catch (error) {
    res.status(error instanceof z.ZodError ? 400 : 500).json({ error: 'Unable to update article state' });
  }
});

/**
 * GET /api/articles
 * Get articles from user's subscribed feeds
 * Query params: limit, offset, unread, liked, feedId, folderId
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).default(0),
      unread: z.string().transform(val => val === 'true').optional(),
      liked: z.string().transform(val => val === 'true').optional(),
      feedId: z.string().uuid().optional(),
      folderId: z.string().uuid().optional(),
      search: z.string().optional(),
      // Inkwell-style fade: by default we hide archived articles. Pass archive=true
      // to view the archive, or archive=all to include both fresh + archived.
      archive: z.enum(['true', 'false', 'all']).optional(),
      // Within the fresh window, bucket by age:
      //   today  = createdAt within last 24h
      //   recent = createdAt 24-48h old
      //   fading = createdAt 48h-7d old
      // Ignored when archive=true (archive has its own window).
      bucket: z.enum(['today', 'recent', 'fading']).optional(),
    });

    const params = schema.parse(req.query);

    // Fast SQL-paginated path for liked articles (works even if user has 0 feed subscriptions)
    if (params.liked === true) {
      const likeWhere: any = { userId: req.user!.userId };
      if (params.search) {
        likeWhere.article = {
          OR: [
            { title: { contains: params.search } },
            { content: { contains: params.search } },
          ],
        };
      }
      const [total, likedRows] = await Promise.all([
        prisma.like.count({ where: likeWhere }),
        prisma.like.findMany({
          where: likeWhere,
          orderBy: { likedAt: 'desc' },
          take: params.limit,
          skip: params.offset,
          include: {
            article: {
              include: {
                feed: { select: { id: true, title: true, siteUrl: true } },
                readArticles: { where: { userId: req.user!.userId }, select: { readAt: true } },
                _count: { select: { comments: true, shares: true, likes: true } },
              },
            },
          },
        }),
      ]);

      const transformedArticles = likedRows.map(row => ({
        ...row.article,
        isRead: row.article.readArticles.length > 0,
        isLiked: true,
        readArticles: undefined,
        likes: undefined,
      }));

      res.json({
        articles: transformedArticles,
        total,
        limit: params.limit,
        offset: params.offset,
        hasMore: params.offset + transformedArticles.length < total,
      });
      return;
    }

    // Get user's subscribed feed IDs (optionally filtered by folder)
    let subscriptionWhere: any = { userId: req.user!.userId };

    if (params.folderId) {
      subscriptionWhere.folderId = params.folderId;
    }

    // Default fresh Today stream only includes subscriptions with cadence === 'today',
    // keeping lens-only and digest-only feeds peacefully out of Today.
    const isDefaultFreshStream =
      !params.feedId &&
      !params.folderId &&
      !params.search &&
      !params.liked &&
      params.archive !== 'true' &&
      params.archive !== 'all';

    if (isDefaultFreshStream) {
      subscriptionWhere.cadence = 'today';
    }

    const subscriptions = await prisma.subscription.findMany({
      where: subscriptionWhere,
      select: { feedId: true },
    });

    const feedIds = subscriptions.map((s: { feedId: string }) => s.feedId);

    if (feedIds.length === 0) {
      res.json({ articles: [], total: 0, limit: params.limit, offset: params.offset, hasMore: false });
      return;
    }

    if (params.feedId && !feedIds.includes(params.feedId)) {
      res.status(403).json({ error: 'Not subscribed to this feed' });
      return;
    }

    // Build query filters
    const where: any = {
      feedId: params.feedId || { in: feedIds },
    };

    if (params.search) {
      const ftsMatch = buildSafeFtsQuery(params.search);
      const ftsHits = ftsMatch ? await queryArticlesFts(ftsMatch, -1, { userId: req.user!.userId, excluded: [] }) : [];
      if (ftsHits.length > 0) {
        where.id = { in: ftsHits.map(r => r.articleId) };
      } else {
        where.OR = [
          // SQLite's LIKE already ignores ASCII case; Prisma rejects `mode` there.
          { title: { contains: params.search } },
          { content: { contains: params.search } },
        ];
      }
    }

    // Inkwell fade: default (and search) include only fresh articles.
    // archive=true → only archived, archive=all → both. The liked view ignores archive state.
    if (!params.liked) {
      if (params.archive === 'true') {
        where.archivedAt = { not: null };
      } else if (params.archive !== 'all') {
        where.archivedAt = null;
      }

      // Within the fresh window, optionally bucket by age (Today/Recent/Fading).
      if (params.archive !== 'true' && params.bucket) {
        const now = Date.now();
        const day = 24 * 60 * 60 * 1000;
        if (params.bucket === 'today') {
          where.createdAt = { gte: new Date(now - day) };
        } else if (params.bucket === 'recent') {
          where.createdAt = { gte: new Date(now - 2 * day), lt: new Date(now - day) };
        } else if (params.bucket === 'fading') {
          where.createdAt = { gte: new Date(now - 7 * day), lt: new Date(now - 2 * day) };
        }
      }
    }

    // Filter by read/unread (only for non-liked since liked can be from any feed)
    if (!params.liked) {
      if (params.unread === true) {
        where.readArticles = {
          none: {
            userId: req.user!.userId,
          },
        };
      } else if (params.unread === false) {
        where.readArticles = {
          some: {
            userId: req.user!.userId,
          },
        };
      }
    }

    // Get total count and paginated articles
    const [total, articles] = await Promise.all([
      prisma.article.count({ where }),
      prisma.article.findMany({
        where,
        include: {
          feed: {
            select: {
              id: true,
              title: true,
              siteUrl: true,
            },
          },
          readArticles: {
            where: { userId: req.user!.userId },
            select: { readAt: true },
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
        orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: params.limit,
        skip: params.offset,
      }),
    ]);

    // Transform response to include isRead and isLiked flags
    const transformedArticles = articles.map((article: any) => ({
      ...article,
      isRead: article.readArticles.length > 0,
      isLiked: article.likes.length > 0,
      readArticles: undefined,
      likes: undefined,
    }));

    res.json({
      articles: transformedArticles,
      total,
      limit: params.limit,
      offset: params.offset,
      hasMore: params.offset + transformedArticles.length < total,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get articles error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/articles/unread-count
 * Get total unread article count across all subscribed feeds
 * Query params: feedId (optional), folderId (optional)
 */
router.get('/unread-count', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      feedId: z.string().uuid().optional(),
      folderId: z.string().uuid().optional(),
    });

    const params = schema.parse(req.query);

    // Get user's subscribed feed IDs (optionally filtered by folder)
    let subscriptionWhere: any = { userId: req.user!.userId };

    if (params.folderId) {
      subscriptionWhere.folderId = params.folderId;
    } else if (!params.feedId) {
      subscriptionWhere.cadence = 'today';
    }

    const subscriptions = await prisma.subscription.findMany({
      where: subscriptionWhere,
      select: { feedId: true },
    });

    const feedIds = subscriptions.map((s: { feedId: string }) => s.feedId);

    if (feedIds.length === 0) {
      res.json({ count: 0 });
      return;
    }

    if (params.feedId && !feedIds.includes(params.feedId)) {
      res.status(403).json({ error: 'Not subscribed to this feed' });
      return;
    }

    // Count unread articles (Inkwell: archived items don't count as unread)
    const count = await prisma.article.count({
      where: {
        feedId: params.feedId || { in: feedIds },
        archivedAt: null,
        readArticles: {
          none: { userId: req.user!.userId }
        }
      }
    });

    res.json({ count });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get unread count error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/articles/:id
 * Get a single article with full details
 */
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const excluded = await excludedUsers(req.user!.userId);
    const article = await prisma.article.findUnique({
      where: { id: req.params.id },
      include: {
        feed: true,
        readArticles: {
          where: { userId: req.user!.userId },
        },
        likes: {
          where: { userId: req.user!.userId },
        },
        _count: {
          select: {
            likes: true,
            comments: true,
            shares: true,
          },
        },
        comments: {
          where: { userId: { notIn: excluded } },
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
        },
        shares: {
          where: { userId: { notIn: excluded } },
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
          orderBy: { createdAt: 'desc' },
        },
      },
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

    // Check if the article has been shared on the instance
    const sharedWithUser = await prisma.share.findFirst({
      where: {
        articleId: article.id,
        userId: { notIn: excluded },
      },
    });

    // A piece someone here has commented on is listed in Friends, so anyone on
    // the instance can open it, the same as a shared piece.
    const discussedOnInstance = article.comments.length > 0;

    if (!subscription && !sharedWithUser && !discussedOnInstance) {
      res.status(403).json({ error: 'No access to this article' });
      return;
    }

    // Opening the article catches the reader up on its thread notifications:
    // clears unread bell items for this article and resets any thread email latch.
    if (req.query.peek !== '1') {
      await prisma.notification.updateMany({
        where: {
          userId: req.user!.userId,
          read: false,
          OR: [
            { comment: { articleId: article.id } },
            { share: { articleId: article.id } },
          ],
        },
        data: { read: true },
      }).catch(() => undefined);
      resetArticleEmailCooldown(req.user!.userId, article.id);
    }

    res.json({
      ...article,
      isRead: article.readArticles.length > 0,
      isLiked: article.likes.length > 0,
      readArticles: undefined,
      likes: undefined,
    });
  } catch (error) {
    console.error('Get article error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/articles/:id/read
 * Mark an article as read
 */
router.post('/:id/read', async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await canAccessArticle(req.user!.userId, req.params.id);
    if (access === 'not-found') { res.status(404).json({ error: 'Article not found' }); return; }
    if (access === 'forbidden') { res.status(403).json({ error: 'No access to this article' }); return; }

    // Create read record atomically; ignore P2002 race on duplicate concurrent clicks
    try {
      await prisma.$transaction([
        prisma.readArticle.create({
          data: {
            userId: req.user!.userId,
            articleId: req.params.id,
          },
        }),
        prisma.user.update({
          where: { id: req.user!.userId },
          data: { articlesReadCount: { increment: 1 } },
        }),
      ]);
    } catch (err: any) {
      if (err?.code !== 'P2002') throw err;
    }

    res.status(204).send();
  } catch (error) {
    console.error('Mark read error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/articles/:id/read
 * Mark an article as unread
 */
router.delete('/:id/read', async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.readArticle.deleteMany({
      where: {
        userId: req.user!.userId,
        articleId: req.params.id,
      },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Mark unread error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST and DELETE /api/articles/:id/star
 * Stars were removed. These stay as no-ops so shipped clients that still
 * replay queued star changes get a success instead of a stuck outbox.
 */
router.post('/:id/star', (_req: Request, res: Response): void => { res.status(204).send(); });
router.delete('/:id/star', (_req: Request, res: Response): void => { res.status(204).send(); });

/**
 * POST /api/articles/:id/like
 * Like an article
 */
router.post('/:id/like', async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.id;
    const access = await canAccessArticle(req.user!.userId, articleId);
    if (access === 'not-found') { res.status(404).json({ error: 'Article not found' }); return; }
    if (access === 'forbidden') { res.status(403).json({ error: 'No access to this article' }); return; }

    // Create like record (upsert to handle duplicates gracefully)
    await prisma.like.upsert({
      where: {
        userId_articleId: {
          userId: req.user!.userId,
          articleId,
        },
      },
      update: {},
      create: {
        userId: req.user!.userId,
        articleId,
      },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Like article error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/articles/:id/like
 * Unlike an article
 */
router.delete('/:id/like', async (req: Request, res: Response): Promise<void> => {
  try {
    const articleId = req.params.id;

    await prisma.like.deleteMany({
      where: {
        userId: req.user!.userId,
        articleId,
      },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Unlike article error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/articles/mark-all-read
 * Mark all unread articles as read
 * Query params: feedId, folderId, beforeDate, bucket (all optional)
 */
router.post('/mark-all-read', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      feedId: z.string().uuid().optional(),
      folderId: z.string().uuid().optional(),
      beforeDate: z.string().datetime().optional(),
      // Same Today / Recent / Fading windows as GET /api/articles. When set, only
      // fresh (unarchived) articles in that window are marked.
      bucket: z.enum(['today', 'recent', 'fading']).optional(),
    });

    const params = schema.parse(req.query);

    // Get user's subscribed feed IDs (optionally filtered by folder)
    const subscriptionWhere: any = { userId: req.user!.userId };
    if (params.folderId) {
      subscriptionWhere.folderId = params.folderId;
    }
    const subscriptions = await prisma.subscription.findMany({
      where: subscriptionWhere,
      select: { feedId: true },
    });

    const feedIds = subscriptions.map((s: { feedId: string }) => s.feedId);

    if (feedIds.length === 0) {
      res.json({ markedCount: 0 });
      return;
    }

    // Build query filters (default to fresh/unarchived articles to avoid scanning history)
    const where: any = { archivedAt: null };

    // Filter by specific feed or all subscribed feeds
    if (params.feedId) {
      // Verify user is subscribed to this feed
      if (!feedIds.includes(params.feedId)) {
        res.status(403).json({ error: 'Not subscribed to this feed' });
        return;
      }
      where.feedId = params.feedId;
    } else {
      where.feedId = { in: feedIds };
    }

    // Filter by date if provided
    if (params.beforeDate) {
      where.publishedAt = { lte: new Date(params.beforeDate) };
    }

    // Limit to one fade bucket (must match the windows in GET /api/articles)
    if (params.bucket) {
      const now = Date.now();
      const day = 24 * 60 * 60 * 1000;
      where.archivedAt = null;
      if (params.bucket === 'today') {
        where.createdAt = { gte: new Date(now - day) };
      } else if (params.bucket === 'recent') {
        where.createdAt = { gte: new Date(now - 2 * day), lt: new Date(now - day) };
      } else {
        where.createdAt = { gte: new Date(now - 7 * day), lt: new Date(now - 2 * day) };
      }
    }

    // Find unread articles
    const unreadArticles = await prisma.article.findMany({
      where: {
        ...where,
        readArticles: {
          none: {
            userId: req.user!.userId,
          },
        },
      },
      select: { id: true },
    });

    if (unreadArticles.length === 0) {
      res.json({ markedCount: 0 });
      return;
    }

    // Bulk create read records
    const readRecords = unreadArticles.map(article => ({
      userId: req.user!.userId,
      articleId: article.id,
    }));

    // Chunk bulk upserts in batches of 200 so SQLite write locks are never held for seconds
    const CHUNK_SIZE = 200;
    for (let i = 0; i < readRecords.length; i += CHUNK_SIZE) {
      const chunk = readRecords.slice(i, i + CHUNK_SIZE);
      await prisma.$transaction(
        chunk.map(record =>
          prisma.readArticle.upsert({
            where: {
              userId_articleId: {
                userId: record.userId,
                articleId: record.articleId,
              },
            },
            update: {},
            create: record,
          })
        )
      );
    }

    res.json({ markedCount: unreadArticles.length });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Mark all read error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/articles/mark-read
 * Mark a specific set of articles as read in one request. Used by the paged
 * Read list, which marks a whole page when you move on from it.
 * Body: { articleIds: string[] } (max 200)
 */
router.post('/mark-read', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      articleIds: z.array(z.string().uuid()).min(1).max(200),
    });
    const { articleIds } = schema.parse(req.body);
    const userId = req.user!.userId;

    // Only articles from feeds this user subscribes to
    const subscriptions = await prisma.subscription.findMany({
      where: { userId },
      select: { feedId: true },
    });
    const feedIds = subscriptions.map((s: { feedId: string }) => s.feedId);

    const unread = await prisma.article.findMany({
      where: {
        id: { in: articleIds },
        feedId: { in: feedIds },
        readArticles: { none: { userId } },
      },
      select: { id: true },
    });

    let newlyMarked = 0;
    if (unread.length > 0) {
      try {
        await prisma.$transaction([
          prisma.readArticle.createMany({
            data: unread.map((a: { id: string }) => ({ userId, articleId: a.id })),
          }),
          prisma.user.update({
            where: { id: userId },
            data: { articlesReadCount: { increment: unread.length } },
          }),
        ]);
        newlyMarked = unread.length;
      } catch (err: any) {
        if (err?.code !== 'P2002') throw err;
        // Concurrent mark-read race: fall back to idempotent per-row creates
        for (const a of unread) {
          try {
            await prisma.readArticle.create({ data: { userId, articleId: a.id } });
            newlyMarked++;
          } catch (inner: any) {
            if (inner?.code !== 'P2002') throw inner;
          }
        }
        if (newlyMarked > 0) {
          await prisma.user.update({
            where: { id: userId },
            data: { articlesReadCount: { increment: newlyMarked } },
          });
        }
      }
    }

    res.json({ markedCount: newlyMarked });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Mark read (batch) error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/articles/mark-unread
 * Undo for mark-read: drop the read records for a set of articles.
 * Body: { articleIds: string[] } (max 200)
 */
router.post('/mark-unread', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      articleIds: z.array(z.string().uuid()).min(1).max(200),
    });
    const { articleIds } = schema.parse(req.body);

    const result = await prisma.readArticle.deleteMany({
      where: { userId: req.user!.userId, articleId: { in: articleIds } },
    });

    res.json({ unmarkedCount: result.count });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Mark unread (batch) error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
