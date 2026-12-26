import { safeFetch } from '../utils/safeFetch';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { NOT_CLIP_FEED } from '../utils/clipFeed';
import { prisma } from '../config/database';
import { deleteUserWithCleanup } from './account';
import { authenticate } from '../middleware/auth';
import { requireAdmin } from '../middleware/admin';

const router = Router();

// All admin routes require authentication and admin privileges
router.use(authenticate, requireAdmin);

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

/**
 * GET /api/admin/analytics/insights
 * Get comprehensive analytics insights (aggregate data only)
 * For Claude Code and admin dashboard
 */
router.get('/analytics/insights', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { getAnalyticsInsights } = await import('../services/analyticsService');
    const insights = await getAnalyticsInsights();
    res.json(insights);
  } catch (error) {
    console.error('Get analytics insights error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/analytics/narrative
 * Get AI-generated narrative from analytics data
 * For quick summaries and insights
 */
router.get('/analytics/narrative', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { getAnalyticsInsights, generateInsightsNarrative } = await import('../services/analyticsService');
    const insights = await getAnalyticsInsights();
    const narrative = await generateInsightsNarrative(insights);
    res.json({ narrative, insights });
  } catch (error) {
    console.error('Get analytics narrative error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/analytics/status
 * Check Umami analytics configuration status
 */
router.get('/analytics/status', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { env } = await import('../config/env');
    const configured = !!(env.UMAMI_API_URL && env.UMAMI_WEBSITE_ID);

    res.json({
      configured,
      umamiUrl: configured ? env.UMAMI_API_URL : null,
      websiteId: configured ? env.UMAMI_WEBSITE_ID : null,
    });
  } catch (error) {
    console.error('Get analytics status error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/email/status
 * Check email service configuration status
 */
router.get('/email/status', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { env } = await import('../config/env');
    const configured = !!(env.RESEND_API_KEY && env.DEFAULT_FROM_EMAIL);

    res.json({
      configured,
      fromEmail: configured ? env.DEFAULT_FROM_EMAIL : null,
      fromName: configured ? env.DEFAULT_FROM_NAME : null,
      provider: configured ? 'resend' : null,
    });
  } catch (error) {
    console.error('Get email status error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/email/test
 * Send a test email to verify email service is working
 */
router.post('/email/test', async (req: Request, res: Response): Promise<void> => {
  try {
    const { to } = req.body;

    if (!to) {
      res.status(400).json({ error: 'Email address is required' });
      return;
    }

    const { sendTestEmail } = await import('../services/emailService');
    const success = await sendTestEmail(to);

    if (success) {
      res.json({ success: true, message: `Test email sent to ${to}` });
    } else {
      res.status(500).json({ error: 'Failed to send test email' });
    }
  } catch (error) {
    console.error('Send test email error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/digests/trigger
 * Manually trigger weekly digest generation for all users
 */
router.post('/digests/trigger', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { generateWeeklyDigests } = await import('../services/digestService');

    // Trigger digest generation asynchronously
    generateWeeklyDigests()
      .then(() => console.log('✓ Manual digest generation completed'))
      .catch((error) => console.error('✗ Manual digest generation failed:', error));

    res.json({
      success: true,
      message: 'Weekly digest generation started. Check server logs for progress.',
    });
  } catch (error) {
    console.error('Trigger digest error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/digests/:id/reformat
 * Regenerate digest content from structured data (useful after formatter updates)
 */
router.post('/digests/:id/reformat', async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const digest = await prisma.digest.findUnique({
      where: { id },
    });

    if (!digest) {
      res.status(404).json({ error: 'Digest not found' });
      return;
    }

    if (!digest.structuredData) {
      res.status(400).json({ error: 'Digest has no structured data to reformat' });
      return;
    }

    const { formatDigestContent } = await import('../services/digestFormatter');
    const structuredDigest = JSON.parse(digest.structuredData as string);
    const newContent = formatDigestContent(structuredDigest);

    await prisma.digest.update({
      where: { id },
      data: { content: newContent },
    });

    res.json({
      success: true,
      message: 'Digest content regenerated successfully',
    });
  } catch (error) {
    console.error('Reformat digest error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/integrations
 * Get status and configuration of all integrations
 */
router.get('/integrations', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { getIntegrationStatus } = await import('../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status);
  } catch (error) {
    console.error('Get integrations error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PUT /api/admin/integrations/llm  (alias: /integrations/claude for the current admin UI)
 * Configure digests: schedule, on/off, and the community's own OpenAI key.
 * A key set in the environment (OPENAI_API_KEY) takes precedence over a saved one.
 * Models come from env (LLM_DIGEST_MODEL, LLM_RECAP_MODEL).
 */
async function updateLlmIntegration(req: Request, res: Response): Promise<void> {
  try {
    const { digestEnabled, digestSchedule, apiKey } = req.body;
    const { setSetting, deleteSetting, SETTINGS } = await import('../services/settingsService');

    if (apiKey !== undefined) {
      if (apiKey === '' || apiKey === null) {
        await deleteSetting(SETTINGS.OPENAI_API_KEY);
      } else if (typeof apiKey === 'string' && apiKey.trim().length >= 20 && apiKey.length <= 400) {
        await setSetting(SETTINGS.OPENAI_API_KEY, apiKey.trim());
      } else {
        res.status(400).json({ error: 'That does not look like an OpenAI API key.' });
        return;
      }
    }

    if (digestEnabled !== undefined) {
      await setSetting(SETTINGS.DIGEST_ENABLED, digestEnabled ? 'true' : 'false');
    }

    if (digestSchedule !== undefined) {
      await setSetting(SETTINGS.DIGEST_SCHEDULE, digestSchedule);
    }

    const { getIntegrationStatus } = await import('../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status.llm);
  } catch (error) {
    console.error('Update LLM integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
router.put('/integrations/llm', updateLlmIntegration);
router.put('/integrations/claude', updateLlmIntegration);
router.put('/integrations/openai', updateLlmIntegration); // the path the admin screen uses

/**
 * GET /api/admin/integrations/llm  (alias: /integrations/claude)
 */
async function getLlmIntegration(_req: Request, res: Response): Promise<void> {
  try {
    const { getIntegrationStatus } = await import('../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status.llm);
  } catch (error) {
    console.error('Get LLM integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
router.get('/integrations/llm', getLlmIntegration);
router.get('/integrations/claude', getLlmIntegration);

/**
 * PUT /api/admin/integrations/email
 * Configure email integration (Resend)
 */
router.put('/integrations/email', async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      apiKey,
      fromEmail,
      fromName,
      tableDigestEnabled,
      tableDigestSchedule,
      onboardingEnabled,
      activityNotificationsEnabled,
    } = req.body;
    const { setSetting, deleteSetting, getSetting, SETTINGS } = await import('../services/settingsService');

    if (apiKey !== undefined) {
      if (apiKey === '' || apiKey === null) {
        await deleteSetting(SETTINGS.RESEND_API_KEY);
      } else {
        await setSetting(SETTINGS.RESEND_API_KEY, String(apiKey).trim());
      }
    }

    if (fromEmail !== undefined) {
      await setSetting(SETTINGS.DEFAULT_FROM_EMAIL, String(fromEmail).trim());
    }

    if (fromName !== undefined) {
      await setSetting(SETTINGS.DEFAULT_FROM_NAME, String(fromName).trim());
    }

    let scheduleChanged = false;
    if (tableDigestEnabled !== undefined) {
      await setSetting(SETTINGS.EMAIL_TABLE_DIGEST_ENABLED, tableDigestEnabled ? 'true' : 'false');
    }

    if (tableDigestSchedule !== undefined && typeof tableDigestSchedule === 'string' && tableDigestSchedule.trim()) {
      await setSetting(SETTINGS.EMAIL_TABLE_DIGEST_SCHEDULE, tableDigestSchedule.trim());
      scheduleChanged = true;
    }

    if (onboardingEnabled !== undefined) {
      await setSetting(SETTINGS.EMAIL_ONBOARDING_ENABLED, onboardingEnabled ? 'true' : 'false');
      if (onboardingEnabled && !(await getSetting(SETTINGS.EMAIL_ONBOARDING_ENABLED_AT))) {
        // Guard existing members: only accounts created after onboarding is enabled enter the sequence.
        await setSetting(SETTINGS.EMAIL_ONBOARDING_ENABLED_AT, new Date().toISOString());
      }
    }

    if (activityNotificationsEnabled !== undefined) {
      await setSetting(
        SETTINGS.EMAIL_ACTIVITY_NOTIFICATIONS_ENABLED,
        activityNotificationsEnabled ? 'true' : 'false'
      );
    }

    if (scheduleChanged) {
      const { startTableDigestScheduler } = await import('../services/tableDigestEmailService');
      await startTableDigestScheduler();
    }

    const { getIntegrationStatus } = await import('../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status.email);
  } catch (error) {
    console.error('Update email integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PUT /api/admin/integrations/deep-links
 * Optional mobile Universal Links / Android App Links association configuration.
 */
router.put('/integrations/deep-links', async (req: Request, res: Response): Promise<void> => {
  try {
    const { iosTeamId, iosBundleId, iosAppStoreId, iosTestflightUrl, androidPackage, androidFingerprints } = req.body;
    const { setSetting, deleteSetting, getDeepLinkConfig, sanitizeTestflightUrl, SETTINGS } = await import('../services/settingsService');

    const saveOrDelete = async (key: string, val: unknown) => {
      if (val === undefined) return;
      const str = typeof val === 'string' ? val.trim() : '';
      if (!str) await deleteSetting(key);
      else await setSetting(key, str);
    };

    if (iosTestflightUrl !== undefined) {
      const rawTf = typeof iosTestflightUrl === 'string' ? iosTestflightUrl.trim() : '';
      if (!rawTf) {
        await deleteSetting(SETTINGS.TESTFLIGHT_PUBLIC_URL);
      } else {
        const cleanTf = sanitizeTestflightUrl(rawTf);
        if (!cleanTf) {
          res.status(400).json({ error: 'TestFlight link must be an https://testflight.apple.com/... URL.' });
          return;
        }
        await setSetting(SETTINGS.TESTFLIGHT_PUBLIC_URL, cleanTf);
      }
    }

    await saveOrDelete(SETTINGS.IOS_APP_TEAM_ID, iosTeamId);
    await saveOrDelete(SETTINGS.IOS_APP_BUNDLE_ID, iosBundleId);
    await saveOrDelete(SETTINGS.IOS_APP_STORE_ID, iosAppStoreId);
    await saveOrDelete(SETTINGS.ANDROID_APP_PACKAGE, androidPackage);
    if (androidFingerprints !== undefined) {
      const joined = Array.isArray(androidFingerprints)
        ? androidFingerprints.join(',')
        : String(androidFingerprints || '').trim();
      await saveOrDelete(SETTINGS.ANDROID_SHA256_FINGERPRINTS, joined);
    }

    res.json(await getDeepLinkConfig());
  } catch (error) {
    console.error('Update deep links integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/starter-feeds & PUT /api/admin/starter-feeds
 * Standalone host-curated starter feed shelf for WelcomeTour (no external services required).
 */
router.get('/starter-feeds', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { getHostStarterFeeds } = await import('../services/settingsService');
    res.json({ feeds: await getHostStarterFeeds() });
  } catch (error) {
    console.error('Get host starter feeds error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/starter-feeds', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      feeds: z
        .array(
          z.object({
            url: z.string().trim().url().max(2048),
            title: z.string().trim().min(1).max(120),
            note: z.string().trim().max(180).optional(),
          })
        )
        .max(12),
    });
    const { feeds } = schema.parse(req.body);
    const { setHostStarterFeeds } = await import('../services/settingsService');
    const saved = await setHostStarterFeeds(feeds);
    res.json({ feeds: saved });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Check the feed URLs and titles.', details: error.issues });
      return;
    }
    console.error('Update host starter feeds error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/email/table-digest/trigger
 * Manually send the Sunday "On the Table" email now (only when Resend + toggle are configured).
 */
router.post('/email/table-digest/trigger', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { sendTableDigestToAllMembers } = await import('../services/tableDigestEmailService');
    const result = await sendTableDigestToAllMembers();
    res.json({ success: true, ...result });
  } catch (error) {
    console.error('Trigger table digest email error:', error);
    res.status(500).json({ error: 'Failed to send Table digest emails' });
  }
});

/**
 * PUT /api/admin/integrations/analytics
 * Configure analytics integration (Umami)
 */
router.put('/integrations/analytics', async (req: Request, res: Response): Promise<void> => {
  try {
    const { enabled, websiteId, scriptUrl } = req.body;
    const { setSetting, SETTINGS } = await import('../services/settingsService');

    if (enabled !== undefined) {
      await setSetting(SETTINGS.UMAMI_ENABLED, enabled ? 'true' : 'false');
    }

    if (websiteId !== undefined) {
      await setSetting(SETTINGS.UMAMI_WEBSITE_ID, websiteId);
    }

    if (scriptUrl !== undefined) {
      await setSetting(SETTINGS.UMAMI_SCRIPT_URL, scriptUrl);
    }

    const { getIntegrationStatus } = await import('../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status.analytics);
  } catch (error) {
    console.error('Update analytics integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/integrations/llm/test  (alias: /integrations/claude/test)
 * Makes one tiny OpenAI call to prove the key and model work.
 */
async function testLlmIntegration(_req: Request, res: Response): Promise<void> {
  try {
    const { checkLlmAvailable, isLlmConfigured } = await import('../services/llmService');
    if (!await isLlmConfigured()) {
      res.status(400).json({ error: 'No OpenAI key is set. Add one above, then test again.' });
      return;
    }
    const ok = await checkLlmAvailable();
    if (ok) {
      res.json({ success: true, message: 'OpenAI is reachable and the key works' });
    } else {
      res.status(400).json({ error: 'OpenAI call failed. Check the key and LLM_RECAP_MODEL.' });
    }
  } catch (error) {
    console.error('Test LLM error:', error);
    res.status(500).json({ error: 'Failed to test LLM' });
  }
}
router.post('/integrations/llm/test', testLlmIntegration);
router.post('/integrations/claude/test', testLlmIntegration);
router.post('/integrations/openai/test', testLlmIntegration);

/**
 * POST /api/admin/integrations/email/test
 * Test email configuration by sending a test email
 */
router.post('/integrations/email/test', async (req: Request, res: Response): Promise<void> => {
  try {
    const { to, template } = req.body;

    if (!to) {
      res.status(400).json({ error: 'Email address is required' });
      return;
    }

    let success = false;
    if (template === 'table') {
      const { assembleTableDigestForUser, renderTableDigestEmail } = await import('../services/tableDigestEmailService');
      const { sendEmail } = await import('../services/emailService');
      const data = await assembleTableDigestForUser(req.user!.userId);
      if (data) {
        const rendered = renderTableDigestEmail(data);
        success = await sendEmail({ to, subject: `[Preview] ${rendered.subject}`, html: rendered.html, text: rendered.text });
      }
    } else if (template === 'welcome') {
      const { renderWelcomeEmailHtml } = await import('../services/lifecycleEmailService');
      const { getInstanceBranding, sendEmail } = await import('../services/emailService');
      const { instanceName, baseUrl } = await getInstanceBranding();
      const shares = await prisma.share.findMany({
        where: { user: { suspended: false } },
        orderBy: { createdAt: 'desc' },
        take: 3,
        include: {
          user: { select: { username: true, displayName: true } },
          article: { select: { id: true, title: true, feed: { select: { title: true } } } },
        },
      });
      const rendered = renderWelcomeEmailHtml({
        instanceName,
        baseUrl,
        recipientName: req.user!.username,
        recentShares: shares.map((s) => ({
          articleId: s.article.id,
          title: s.article.title,
          feedTitle: s.article.feed.title,
          sharerName: s.user.displayName || s.user.username,
          note: s.note,
        })),
      });
      success = await sendEmail({ to, subject: `[Preview] ${rendered.subject}`, html: rendered.html, text: rendered.text });
    } else if (template === 'mention') {
      const { renderActivityPullEmailHtml } = await import('../services/lifecycleEmailService');
      const { getInstanceBranding, sendEmail } = await import('../services/emailService');
      const { instanceName, baseUrl } = await getInstanceBranding();
      const rendered = renderActivityPullEmailHtml({
        instanceName,
        baseUrl,
        recipientName: req.user!.username,
        items: [
          {
            kind: 'mention',
            actorName: 'Sam',
            articleId: 'preview',
            articleTitle: 'What makes a calm reading room actually stick',
            commentId: 'preview-comment',
            excerpt: `@${req.user!.username} this middle section reminded me of our conversation last week — curious what you think.`,
          },
        ],
      });
      success = await sendEmail({ to, subject: `[Preview] ${rendered.subject}`, html: rendered.html, text: rendered.text });
    } else {
      const { sendTestEmail } = await import('../services/emailService');
      success = await sendTestEmail(to);
    }

    if (success) {
      res.json({ success: true, message: `Email sent to ${to}` });
    } else {
      res.status(500).json({ error: 'Failed to send test email. Check your Resend API key and verified sender.' });
    }
  } catch (error) {
    console.error('Test email error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================
// ANNOUNCEMENT MANAGEMENT
// ============================================

/**
 * GET /api/admin/announcements
 * List all announcements with optional filtering
 */
router.get('/announcements', async (req: Request, res: Response): Promise<void> => {
  try {
    const isActive = req.query.active === 'true' ? true : req.query.active === 'false' ? false : undefined;

    const where: any = {};
    if (isActive !== undefined) {
      where.isActive = isActive;
    }

    const announcements = await prisma.announcement.findMany({
      where,
      select: {
        id: true,
        title: true,
        content: true,
        type: true,
        priority: true,
        isActive: true,
        startsAt: true,
        expiresAt: true,
        targetRole: true,
        createdAt: true,
        updatedAt: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
        _count: {
          select: {
            dismissals: true,
          },
        },
      },
      orderBy: [
        { priority: 'desc' },
        { createdAt: 'desc' },
      ],
    });

    res.json({ announcements });
  } catch (error) {
    console.error('Get announcements error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/announcements
 * Create a new announcement
 */
router.post('/announcements', async (req: Request, res: Response): Promise<void> => {
  try {
    const announcementSchema = z.object({
      title: z.string().min(1).max(200),
      content: z.string().min(1), // Markdown content
      type: z.enum(['modal', 'notification']).default('modal'),
      priority: z.number().int().default(0),
      isActive: z.boolean().default(true),
      startsAt: z.string().datetime().optional(),
      expiresAt: z.string().datetime().optional().nullable(),
      targetRole: z.enum(['user', 'admin']).optional().nullable(),
    });

    const validatedData = announcementSchema.parse(req.body);

    const announcement = await prisma.announcement.create({
      data: {
        title: validatedData.title,
        content: validatedData.content,
        type: validatedData.type,
        priority: validatedData.priority,
        isActive: validatedData.isActive,
        startsAt: validatedData.startsAt ? new Date(validatedData.startsAt) : new Date(),
        expiresAt: validatedData.expiresAt ? new Date(validatedData.expiresAt) : null,
        targetRole: validatedData.targetRole || null,
        createdById: req.user!.userId,
      },
      select: {
        id: true,
        title: true,
        content: true,
        type: true,
        priority: true,
        isActive: true,
        startsAt: true,
        expiresAt: true,
        targetRole: true,
        createdAt: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
      },
    });

    res.status(201).json(announcement);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Create announcement error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/admin/announcements/:id
 * Update an existing announcement
 */
router.patch('/announcements/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const updateSchema = z.object({
      title: z.string().min(1).max(200).optional(),
      content: z.string().min(1).optional(),
      type: z.enum(['modal', 'notification']).optional(),
      priority: z.number().int().optional(),
      isActive: z.boolean().optional(),
      startsAt: z.string().datetime().optional(),
      expiresAt: z.string().datetime().optional().nullable(),
      targetRole: z.enum(['user', 'admin']).optional().nullable(),
    });

    const validatedData = updateSchema.parse(req.body);

    // Build update data
    const updateData: any = {};
    if (validatedData.title !== undefined) updateData.title = validatedData.title;
    if (validatedData.content !== undefined) updateData.content = validatedData.content;
    if (validatedData.type !== undefined) updateData.type = validatedData.type;
    if (validatedData.priority !== undefined) updateData.priority = validatedData.priority;
    if (validatedData.isActive !== undefined) updateData.isActive = validatedData.isActive;
    if (validatedData.startsAt !== undefined) updateData.startsAt = new Date(validatedData.startsAt);
    if (validatedData.expiresAt !== undefined) updateData.expiresAt = validatedData.expiresAt ? new Date(validatedData.expiresAt) : null;
    if (validatedData.targetRole !== undefined) updateData.targetRole = validatedData.targetRole;

    const announcement = await prisma.announcement.update({
      where: { id: req.params.id },
      data: updateData,
      select: {
        id: true,
        title: true,
        content: true,
        type: true,
        priority: true,
        isActive: true,
        startsAt: true,
        expiresAt: true,
        targetRole: true,
        createdAt: true,
        updatedAt: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
      },
    });

    res.json(announcement);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update announcement error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/admin/announcements/:id
 * Delete an announcement
 */
router.delete('/announcements/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.announcement.delete({
      where: { id: req.params.id },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Delete announcement error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/comments/migrate-links
 * Process existing comments to extract URLs and detect RSS feeds
 */
router.post('/comments/migrate-links', async (_req: Request, res: Response): Promise<void> => {
  try {
    // Import the helper functions from comments route
    const RSSParser = (await import('rss-parser')).default;
    const parser = new RSSParser();

    function extractURLs(text: string): string[] {
      const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;
      const matches = text.match(urlRegex) || [];
      return matches.map(url => {
        if (url.startsWith('www.')) {
          return `https://${url}`;
        }
        return url;
      });
    }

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

        // Look for RSS/Atom feed links in HTML
        const feedLinkRegex = /<link[^>]*(?:type=["']application\/(?:rss|atom)\+xml["']|rel=["']alternate["'])[^>]*>/gi;
        const feedLinks = html.match(feedLinkRegex) || [];

        for (const linkTag of feedLinks) {
          const hrefMatch = linkTag.match(/href=["']([^"']+)["']/i);
          if (hrefMatch) {
            let feedUrl = hrefMatch[1];

            // Convert relative URLs to absolute
            if (feedUrl.startsWith('/')) {
              const urlObj = new URL(url);
              feedUrl = `${urlObj.protocol}//${urlObj.host}${feedUrl}`;
            }

            // Try to parse this feed
            try {
              const feed = await parser.parseString(await (await safeFetch(feedUrl, { timeoutMs: 5000 })).text());
              return {
                url,
                feedUrl,
                title: feed.title || undefined
              };
            } catch (e) {
              continue;
            }
          }
        }

        // No feed found
        return { url };
      } catch (error) {
        console.error(`Failed to detect feed for ${url}:`, error);
        return { url };
      }
    }

    // Get all comments that don't have links processed yet
    const comments = await prisma.comment.findMany({
      where: {
        links: null,
      },
      select: {
        id: true,
        content: true,
      },
    });

    if (comments.length === 0) {
      res.json({
        success: true,
        message: 'No comments to process',
        processed: 0,
        withFeeds: 0,
      });
      return;
    }

    let processed = 0;
    let withFeeds = 0;

    // Process comments in batches to avoid overwhelming the system
    for (const comment of comments) {
      const urls = extractURLs(comment.content);

      if (urls.length > 0) {
        const linkPromises = urls.map(url => detectFeedForURL(url));
        const detectedLinks = await Promise.all(linkPromises);

        // Filter to only include links that have a feed
        const links = detectedLinks.filter(link => link && link.feedUrl) as any[];

        if (links.length > 0) {
          await prisma.comment.update({
            where: { id: comment.id },
            data: {
              links: JSON.stringify(links),
            },
          });
          withFeeds++;
        } else {
          // Mark as processed even if no feeds found
          await prisma.comment.update({
            where: { id: comment.id },
            data: {
              links: JSON.stringify([]),
            },
          });
        }
      } else {
        // Mark as processed (no URLs found)
        await prisma.comment.update({
          where: { id: comment.id },
          data: {
            links: JSON.stringify([]),
          },
        });
      }

      processed++;
    }

    res.json({
      success: true,
      message: `Processed ${processed} comments`,
      processed,
      withFeeds,
    });
  } catch (error) {
    console.error('Migrate comment links error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
