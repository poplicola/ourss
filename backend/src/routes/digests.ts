import rateLimit from 'express-rate-limit';
import { env } from '../config/env';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { createDigest } from '../services/digestService';

const router = Router();
import { isLlmConfigured } from '../services/settingsService';

// A key can be added or removed in the admin screen while the server runs, so check per request.
const isGenerationEnabled = async () => env.FEATURES.has('digests') && await isLlmConfigured();

// All routes require authentication
router.use(authenticate);
// Disabling the feature hides all digest operations without deleting stored data.
// DIGEST_ENABLED controls scheduled generation, not access to existing digests.
router.use((_req, res, next) => {
  if (!env.FEATURES.has('digests')) {
    res.status(403).json({ error: 'Digests are not enabled for this community.' });
    return;
  }
  next();
});

/**
 * GET /api/digests
 * Get user's digests (paginated)
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      limit: z.coerce.number().int().min(1).max(100).default(20),
      offset: z.coerce.number().int().min(0).default(0),
      type: z.enum(['personal', 'instance']).optional(),
    });

    const params = schema.parse(req.query);

    const where: any = { userId: req.user!.userId };
    if (params.type) {
      where.type = params.type;
    }

    const [digests, total] = await Promise.all([
      prisma.digest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: params.limit,
        skip: params.offset,
        select: {
          id: true,
          type: true,
          startDate: true,
          endDate: true,
          summary: true,
          metadata: true,
          createdAt: true,
        },
      }),
      prisma.digest.count({ where }),
    ]);

    res.json({ digests, total });
  } catch (error) {
    console.error('Error fetching digests:', error);
    res.status(400).json({ error: 'Failed to fetch digests' });
  }
});

/**
 * GET /api/digests/latest
 * Get user's most recent digest
 */
router.get('/latest', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      type: z.enum(['personal', 'instance']).optional(),
    });

    const params = schema.parse(req.query);

    const where: any = { userId: req.user!.userId };
    if (params.type) {
      where.type = params.type;
    }

    const digest = await prisma.digest.findFirst({
      where,
      orderBy: { createdAt: 'desc' },
    });

    if (!digest) {
      res.status(404).json({ error: 'No digest found' });
      return;
    }

    res.json(digest);
  } catch (error) {
    console.error('Error fetching latest digest:', error);
    res.status(400).json({ error: 'Failed to fetch latest digest' });
  }
});

/**
 * GET /api/digests/preferences
 * Get user's digest preferences
 */
router.get('/preferences', async (req: Request, res: Response): Promise<void> => {
  try {
    let preferences = await prisma.userDigestPreferences.findUnique({
      where: { userId: req.user!.userId },
    });

    // Create default preferences if they don't exist
    if (!preferences) {
      preferences = await prisma.userDigestPreferences.create({
        data: {
          userId: req.user!.userId,
          enabled: true,
          digestType: 'personal',
        },
      });
    }

    res.json(preferences);
  } catch (error) {
    console.error('Error fetching digest preferences:', error);
    res.status(500).json({ error: 'Failed to fetch preferences' });
  }
});

/**
 * PUT /api/digests/preferences
 * Update user's digest preferences
 */
router.put('/preferences', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      enabled: z.boolean().optional(),
      digestType: z.enum(['personal', 'instance']).optional(),
      emailDigests: z.boolean().optional(),
    });

    const params = schema.parse(req.body);

    const preferences = await prisma.userDigestPreferences.upsert({
      where: { userId: req.user!.userId },
      update: params,
      create: {
        userId: req.user!.userId,
        enabled: params.enabled ?? true,
        digestType: params.digestType ?? 'personal',
        emailDigests: params.emailDigests ?? true,
      },
    });

    res.json(preferences);
  } catch (error) {
    console.error('Error updating digest preferences:', error);
    res.status(400).json({ error: 'Failed to update preferences' });
  }
});

/**
 * DELETE /api/digests/:id
 * Delete a specific digest
 */
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    // Check if digest exists and belongs to user
    const digest = await prisma.digest.findFirst({
      where: {
        id,
        userId: req.user!.userId,
      },
    });

    if (!digest) {
      res.status(404).json({ error: 'Digest not found' });
      return;
    }

    // Delete the digest
    await prisma.digest.delete({
      where: { id },
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting digest:', error);
    res.status(500).json({ error: 'Failed to delete digest' });
  }
});

/**
 * GET /api/digests/first-digest-status
 * Check if user is eligible to generate their first digest
 * Returns requirements and whether they're met
 */
router.get('/first-digest-status', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    // Check if user has any digests
    const digestCount = await prisma.digest.count({
      where: { userId },
    });

    const hasDigests = digestCount > 0;

    // Get user's current stats
    const [subscriptionsCount, sharesCount, likesCount] = await Promise.all([
      prisma.subscription.count({ where: { userId } }),
      prisma.share.count({ where: { userId } }),
      prisma.like.count({ where: { userId } }),
    ]);

    // Requirements
    const requirements = {
      feeds: {
        required: 10,
        current: subscriptionsCount,
        met: subscriptionsCount >= 10,
      },
      shares: {
        required: 2,
        current: sharesCount,
        met: sharesCount >= 2,
      },
      likes: {
        required: 1,
        current: likesCount,
        met: likesCount >= 1,
      },
    };

    const allRequirementsMet = requirements.feeds.met && requirements.shares.met && requirements.likes.met;
    const generationEnabled = await isGenerationEnabled();
    const canGenerate = generationEnabled && !hasDigests && allRequirementsMet;

    res.json({
      hasDigests,
      canGenerate,
      generationEnabled,
      requirements,
    });
  } catch (error) {
    console.error('Error checking first digest status:', error);
    res.status(500).json({ error: 'Failed to check digest status' });
  }
});

const generateFirstLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: 2,
  standardHeaders: true,
  legacyHeaders: false,
});
const inFlightFirstDigests = new Set<string>();

/**
 * POST /api/digests/generate-first
 * Generate user's first digest manually
 * Requires: 10+ subscriptions, 2+ shares, 1+ like, and no existing digests
 */
router.post('/generate-first', generateFirstLimiter, async (req: Request, res: Response): Promise<void> => {
  if (!await isGenerationEnabled()) { res.status(403).json({ error: 'Digest generation is not enabled for this community.' }); return; }
  const userId = req.user!.userId;
  if (inFlightFirstDigests.has(userId)) {
    res.status(409).json({ error: 'Your digest is already being generated.' });
    return;
  }
  inFlightFirstDigests.add(userId);
  try {

    // Check if user has any digests
    const digestCount = await prisma.digest.count({
      where: { userId },
    });

    if (digestCount > 0) {
      res.status(400).json({ error: 'You have already generated a digest. Weekly digests will be automatically created for you.' });
      return;
    }

    // Check requirements
    const [subscriptionsCount, sharesCount, likesCount] = await Promise.all([
      prisma.subscription.count({ where: { userId } }),
      prisma.share.count({ where: { userId } }),
      prisma.like.count({ where: { userId } }),
    ]);

    const missingRequirements: string[] = [];
    if (subscriptionsCount < 10) {
      missingRequirements.push(`Subscribe to ${10 - subscriptionsCount} more feed(s)`);
    }
    if (sharesCount < 2) {
      missingRequirements.push(`Share ${2 - sharesCount} more article(s)`);
    }
    if (likesCount < 1) {
      missingRequirements.push('Like at least 1 article');
    }

    if (missingRequirements.length > 0) {
      res.status(400).json({
        error: 'Requirements not met to generate your first digest',
        missingRequirements,
        requirements: {
          feeds: { required: 10, current: subscriptionsCount },
          shares: { required: 2, current: sharesCount },
          likes: { required: 1, current: likesCount },
        },
      });
      return;
    }

    // Generate digest for last 7 days
    const endDate = new Date();
    const startDate = new Date(endDate);
    startDate.setDate(startDate.getDate() - 7);

    const digest = await createDigest(userId, startDate, endDate, 'personal');

    if (!digest) {
      // Quiet week: nothing read and nothing faded out unread, so there's nothing to digest.
      res.json({ success: true, digest: null, message: 'Nothing to digest this week' });
      return;
    }

    res.json({
      success: true,
      digest: {
        id: digest.id,
        type: digest.type,
        startDate: digest.startDate,
        endDate: digest.endDate,
        summary: digest.summary,
        createdAt: digest.createdAt,
      },
    });
  } catch (error: any) {
    console.error('Error generating first digest:', error);
    res.status(500).json({
      error: 'Failed to generate digest',
      details: error.message || 'Internal server error',
    });
  } finally {
    inFlightFirstDigests.delete(userId);
  }
});

/**
 * GET /api/digests/:id
 * Get specific digest by ID
 */
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const digest = await prisma.digest.findFirst({
      where: {
        id,
        userId: req.user!.userId,
      },
    });

    if (!digest) {
      res.status(404).json({ error: 'Digest not found' });
      return;
    }

    res.json(digest);
  } catch (error) {
    console.error('Error fetching digest:', error);
    res.status(400).json({ error: 'Failed to fetch digest' });
  }
});

export default router;
