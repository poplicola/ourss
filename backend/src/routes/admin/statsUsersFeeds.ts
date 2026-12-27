import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { NOT_CLIP_FEED } from '../../utils/clipFeed';
import { prisma } from '../../config/database';
import { deleteUserWithCleanup } from '../account';

const router = Router();

/**
 * GET /api/admin/stats
 * Get instance statistics
 */
router.get('/stats', async (_req: Request, res: Response): Promise<void> => {
  try {
    const [
      totalUsers,
      activeUsers,
      totalFeeds,
      totalArticles,
      totalSubscriptions,
      totalShares,
      totalComments,
      brokenFeeds,
    ] = await Promise.all([
      // Total users
      prisma.user.count(),

      // Active users (performed any action within last 7 days)
      prisma.user.count({
        where: {
          OR: [
            {
              shares: {
                some: {
                  createdAt: {
                    gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
                  },
                },
              },
            },
            {
              comments: {
                some: {
                  createdAt: {
                    gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
                  },
                },
              },
            },
            {
              likes: {
                some: {
                  likedAt: {
                    gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
                  },
                },
              },
            },
            {
              readArticles: {
                some: {
                  readAt: {
                    gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
                  },
                },
              },
            },
          ],
        },
      }),

      // Total feeds
      prisma.feed.count({ where: NOT_CLIP_FEED }),

      // Total articles
      prisma.article.count(),

      // Total subscriptions
      prisma.subscription.count(),

      // Total shares
      prisma.share.count(),

      // Total comments
      prisma.comment.count(),

      // Broken feeds (feeds with errors)
      prisma.feed.count({
        where: {
          fetchError: { not: null },
        },
      }),
    ]);

    // Get most popular feeds
    const popularFeeds = await prisma.feed.findMany({
      where: NOT_CLIP_FEED,
      select: {
        id: true,
        title: true,
        url: true,
        _count: {
          select: {
            subscriptions: true,
          },
        },
      },
      orderBy: {
        subscriptions: {
          _count: 'desc',
        },
      },
      take: 10,
    });

    // Get recently active users (based on shares, comments, likes)
    // Get users with recent activity and join with their latest activity timestamp
    const recentShares = await prisma.share.findMany({
      select: {
        userId: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
      take: 50,
    });

    const recentComments = await prisma.comment.findMany({
      select: {
        userId: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
      take: 50,
    });

    const recentLikes = await prisma.like.findMany({
      select: {
        userId: true,
        likedAt: true,
        user: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
      },
      orderBy: {
        likedAt: 'desc',
      },
      take: 50,
    });

    // Combine and deduplicate by user, keeping the most recent activity
    const userActivityMap = new Map<string, { user: any; lastActivity: Date }>();

    recentShares.forEach(share => {
      const existing = userActivityMap.get(share.userId);
      if (!existing || share.createdAt > existing.lastActivity) {
        userActivityMap.set(share.userId, {
          user: { ...share.user, createdAt: share.createdAt },
          lastActivity: share.createdAt,
        });
      }
    });

    recentComments.forEach(comment => {
      const existing = userActivityMap.get(comment.userId);
      if (!existing || comment.createdAt > existing.lastActivity) {
        userActivityMap.set(comment.userId, {
          user: { ...comment.user, createdAt: comment.createdAt },
          lastActivity: comment.createdAt,
        });
      }
    });

    recentLikes.forEach(like => {
      const existing = userActivityMap.get(like.userId);
      if (!existing || like.likedAt > existing.lastActivity) {
        userActivityMap.set(like.userId, {
          user: { ...like.user, createdAt: like.likedAt },
          lastActivity: like.likedAt,
        });
      }
    });

    // Sort by most recent activity and take top 5
    const recentUsers = Array.from(userActivityMap.values())
      .sort((a, b) => b.lastActivity.getTime() - a.lastActivity.getTime())
      .slice(0, 5)
      .map(item => item.user);

    res.json({
      totalUsers,
      activeUsers,
      totalFeeds,
      totalArticles,
      totalSubscriptions,
      totalShares,
      totalComments,
      brokenFeeds,
      popularFeeds,
      recentUsers,
    });
  } catch (error) {
    console.error('Get admin stats error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/users
 * List all users with pagination and search
 */
router.get('/users', async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const search = req.query.search as string | undefined;
    const skip = (page - 1) * limit;

    const where = search
      ? {
          OR: [
            { username: { contains: search } },
            { email: { contains: search } },
            { displayName: { contains: search } },
          ],
        }
      : {};

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          username: true,
          email: true,
          displayName: true,
          avatar: true,
          role: true,
          isAdmin: true,
          createdAt: true,
          firstLoginAt: true,
          _count: {
            select: {
              subscriptions: true,
              followers: true,
              following: true,
              shares: true,
              comments: true,
            },
          },
        },
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: limit,
      }),
      prisma.user.count({ where }),
    ]);

    res.json({
      users,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/users/:id
 * Get detailed user information
 */
router.get('/users/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        username: true,
        email: true,
        displayName: true,
        avatar: true,
        bio: true,
        role: true,
        isAdmin: true,
        createdAt: true,
        updatedAt: true,
        firstLoginAt: true,
        _count: {
          select: {
            subscriptions: true,
            followers: true,
            following: true,
            shares: true,
            comments: true,
            likes: true,
            readArticles: true,
            createdInviteCodes: true,
          },
        },
      },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json(user);
  } catch (error) {
    console.error('Get user details error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/admin/users/:id
 * Update user (role, admin status, etc.)
 */
router.patch('/users/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const updateSchema = z.object({
      role: z.enum(['user', 'moderator', 'admin']).optional(),
      isAdmin: z.boolean().optional(),
    });

    const validatedData = updateSchema.parse(req.body);

    // Keep role and isAdmin synchronized so demoting role never leaves isAdmin=true (or vice versa)
    const updateData: { role?: 'user' | 'moderator' | 'admin'; isAdmin?: boolean } = { ...validatedData };
    if (validatedData.role !== undefined && validatedData.isAdmin === undefined) {
      updateData.isAdmin = validatedData.role === 'admin';
    } else if (validatedData.isAdmin !== undefined && validatedData.role === undefined) {
      updateData.role = validatedData.isAdmin ? 'admin' : 'user';
    } else if (validatedData.role !== undefined && validatedData.isAdmin !== undefined) {
      updateData.isAdmin = validatedData.role === 'admin';
    }

    // Prevent admins from demoting themselves
    if (req.params.id === req.user!.userId && (updateData.isAdmin === false || updateData.role !== 'admin')) {
      res.status(400).json({ error: 'Cannot demote yourself' });
      return;
    }

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: updateData,
      select: {
        id: true,
        username: true,
        email: true,
        role: true,
        isAdmin: true,
      },
    });

    res.json(user);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/admin/users/:id
 * Delete a user
 */
router.delete('/users/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    // Prevent admins from deleting themselves
    if (req.params.id === req.user!.userId) {
      res.status(400).json({ error: 'Cannot delete yourself' });
      return;
    }

    const result = await deleteUserWithCleanup(req.params.id, true);
    if (result === 'not-found') {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (result === 'last-admin') {
      res.status(409).json({ error: 'Cannot delete the last administrator' });
      return;
    }

    res.status(204).send();
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/feeds
 * List all feeds with health status
 */
router.get('/feeds', async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 50));
    const status = req.query.status as string | undefined; // 'broken', 'healthy', 'all'
    const skip = (page - 1) * limit;

    let where: any = { ...NOT_CLIP_FEED };

    if (status === 'broken') {
      where.fetchError = { not: null };
    } else if (status === 'healthy') {
      where.fetchError = null;
    }

    const [feeds, total] = await Promise.all([
      prisma.feed.findMany({
        where,
        select: {
          id: true,
          url: true,
          title: true,
          description: true,
          siteUrl: true,
          lastFetchedAt: true,
          lastSuccessAt: true,
          fetchError: true,
          createdAt: true,
          _count: {
            select: {
              subscriptions: true,
              articles: true,
            },
          },
        },
        orderBy: {
          lastFetchedAt: 'desc',
        },
        skip,
        take: limit,
      }),
      prisma.feed.count({ where }),
    ]);

    res.json({
      feeds,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('Get feeds error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/feeds/:id/refresh
 * Force refresh a specific feed
 */
router.post('/feeds/:id/refresh', async (req: Request, res: Response): Promise<void> => {
  try {
    const feed = await prisma.feed.findUnique({
      where: { id: req.params.id },
    });

    if (!feed) {
      res.status(404).json({ error: 'Feed not found' });
      return;
    }

    // This would trigger the feed poller to refresh this specific feed
    // For now, we'll just update the lastFetchedAt timestamp as a placeholder
    // In a real implementation, you'd queue this feed for immediate polling
    const updatedFeed = await prisma.feed.update({
      where: { id: req.params.id },
      data: {
        lastFetchedAt: new Date(),
      },
    });

    res.json({ message: 'Feed refresh queued', feed: updatedFeed });
  } catch (error) {
    console.error('Refresh feed error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/admin/feeds/:id
 * Delete a feed (and all its articles)
 */
router.delete('/feeds/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.feed.delete({
      where: { id: req.params.id },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Delete feed error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/config
 * Get instance configuration
 */
router.get('/config', async (_req: Request, res: Response): Promise<void> => {
  try {
    // Get or create instance config
    let instance = await prisma.instance.findFirst();

    if (!instance) {
      instance = await prisma.instance.create({
        data: {
          name: 'ourss Instance',
          description: 'A self-hosted RSS reader',
          allowRegistration: true,
          maxUsers: 0,
        },
      });
    }

    res.json(instance);
  } catch (error) {
    console.error('Get config error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/admin/config
 * Update instance configuration
 */
router.patch('/config', async (req: Request, res: Response): Promise<void> => {
  try {
    const configSchema = z.object({
      name: z.string().min(1).max(100).optional(),
      description: z.string().max(500).optional(),
      allowRegistration: z.boolean().optional(),
      maxUsers: z.number().int().min(0).optional(),
    });

    const validatedData = configSchema.parse(req.body);

    // Get or create instance config
    let instance = await prisma.instance.findFirst();

    if (!instance) {
      instance = await prisma.instance.create({
        data: {
          name: validatedData.name || 'ourss Instance',
          description: validatedData.description || 'A self-hosted RSS reader',
          allowRegistration: validatedData.allowRegistration ?? true,
          maxUsers: validatedData.maxUsers ?? 0,
        },
      });
    } else {
      instance = await prisma.instance.update({
        where: { id: instance.id },
        data: validatedData,
      });
    }

    res.json(instance);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update config error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/invites
 * Get all invite codes from all users
 */
router.get('/invites', async (_req: Request, res: Response): Promise<void> => {
  try {
    const invites = await prisma.inviteCode.findMany({
      select: {
        id: true,
        code: true,
        createdAt: true,
        usedAt: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
        usedBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    res.json({ invites });
  } catch (error) {
    console.error('Get all invites error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
