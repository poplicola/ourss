import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';

const router = Router();

// All routes require authentication
router.use(authenticate);

/**
 * Generate a fun, memorable invite code
 */
function generateFunCode(): string {
  const adjectives = [
    'SUPER', 'MEGA', 'ULTRA', 'COSMIC', 'EPIC', 'AWESOME', 'RADICAL',
    'STELLAR', 'GROOVY', 'FUNKY', 'DISCO', 'NEON', 'TURBO', 'HYPER',
    'ELECTRIC', 'QUANTUM', 'GALACTIC', 'LEGENDARY', 'MAGICAL', 'MYSTIC'
  ];

  const nouns = [
    'PANDA', 'DRAGON', 'PHOENIX', 'UNICORN', 'ROBOT', 'NINJA', 'PIRATE',
    'WIZARD', 'KNIGHT', 'VIKING', 'SAMURAI', 'DINO', 'SHARK', 'EAGLE',
    'TIGER', 'WOLF', 'BEAR', 'LION', 'FALCON', 'HAWK', 'COBRA', 'RAVEN'
  ];

  const verbs = [
    'READS', 'ROCKS', 'RULES', 'WINS', 'CODES', 'VIBES', 'FLOWS', 'JAMS',
    'SHINES', 'SOARS', 'DANCES', 'JUMPS', 'FLIES', 'SURFS', 'ROLLS'
  ];

  const adjective = adjectives[crypto.randomInt(adjectives.length)];
  const noun = nouns[crypto.randomInt(nouns.length)];
  const verb = verbs[crypto.randomInt(verbs.length)];
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();

  return `${adjective}-${noun}-${verb}-${suffix}`;
}

/**
 * POST /api/invites
 * Generate a new invite code
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    // Check if user is admin
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { isAdmin: true },
    });
    const isAdmin = user?.isAdmin ?? false;

    // Atomically enforce weekly quota and create invite inside a transaction
    const result = await prisma.$transaction(async tx => {
      if (!isAdmin) {
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const recentInvites = await tx.inviteCode.findMany({
          where: {
            createdById: userId,
            createdAt: { gte: sevenDaysAgo },
          },
          orderBy: { createdAt: 'asc' },
        });

        if (recentInvites.length >= 2) {
          const oldestInvite = recentInvites[0];
          const nextAvailableDate = new Date(oldestInvite.createdAt.getTime() + 7 * 24 * 60 * 60 * 1000);
          return {
            rateLimited: true as const,
            nextAvailableAt: nextAvailableDate.toISOString(),
            currentCount: recentInvites.length,
          };
        }
      }

      for (let attempt = 0; attempt < 10; attempt++) {
        const code = generateFunCode();
        try {
          const inviteCode = await tx.inviteCode.create({
            data: { code, createdById: userId },
            include: {
              usedBy: {
                select: { id: true, username: true, displayName: true, avatar: true },
              },
            },
          });
          return { rateLimited: false as const, inviteCode };
        } catch (err: any) {
          if (err?.code === 'P2002') continue;
          throw err;
        }
      }
      throw new Error('Failed to generate unique invite code');
    });

    if (result.rateLimited) {
      res.status(429).json({
        error: 'You can only generate 2 invite codes per week. Please try again later.',
        nextAvailableAt: result.nextAvailableAt,
        currentCount: result.currentCount,
        limit: 2,
      });
      return;
    }

    res.json({ inviteCode: result.inviteCode });
  } catch (error) {
    console.error('Generate invite code error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/invites
 * List user's created invite codes with usage stats
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    // Check if user is admin
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { isAdmin: true },
    });
    const isAdmin = user?.isAdmin ?? false;

    const inviteCodes = await prisma.inviteCode.findMany({
      where: {
        createdById: userId,
      },
      include: {
        usedBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    // Calculate rate limit info (admins have unlimited)
    let rateLimitInfo;

    if (isAdmin) {
      // Admins have unlimited invite codes
      rateLimitInfo = {
        isAdmin: true,
        unlimited: true,
        currentCount: inviteCodes.length,
        limit: null,
        remaining: null,
        nextAvailableAt: null,
      };
    } else {
      // Regular users have rate limit
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const recentInvites = await prisma.inviteCode.findMany({
        where: {
          createdById: userId,
          createdAt: {
            gte: sevenDaysAgo,
          },
        },
        orderBy: {
          createdAt: 'asc',
        },
      });

      rateLimitInfo = {
        isAdmin: false,
        unlimited: false,
        currentCount: recentInvites.length,
        limit: 2,
        remaining: Math.max(0, 2 - recentInvites.length),
        nextAvailableAt: recentInvites.length >= 2
          ? new Date(recentInvites[0].createdAt.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString()
          : null,
      };
    }

    res.json({ inviteCodes, rateLimitInfo });
  } catch (error) {
    console.error('List invite codes error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/invites/:id
 * Delete/revoke an invite code
 */
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { id } = req.params;

    // Check if code exists and belongs to user
    const inviteCode = await prisma.inviteCode.findUnique({
      where: { id },
    });

    if (!inviteCode) {
      res.status(404).json({ error: 'Invite code not found' });
      return;
    }

    if (inviteCode.createdById !== userId) {
      res.status(403).json({ error: 'You can only delete your own invite codes' });
      return;
    }

    // Don't allow deletion if code has been used
    if (inviteCode.usedById) {
      res.status(400).json({ error: 'Cannot delete invite code that has been used' });
      return;
    }

    // Delete the code
    await prisma.inviteCode.delete({
      where: { id },
    });

    res.json({ message: 'Invite code deleted successfully' });
  } catch (error) {
    console.error('Delete invite code error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
