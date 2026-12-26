import { Router, Request, Response } from 'express';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';

const router = Router();

// All announcement routes require authentication
router.use(authenticate);

/**
 * GET /api/announcements/active
 * Get active announcements for the current user
 * Filters by: isActive, startsAt <= now, expiresAt > now (or null), targetRole matches user
 * Excludes: dismissed announcements
 */
router.get('/active', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    // Get user's role
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });

    if (!user) {
      res.status(401).json({ error: 'User not found' });
      return;
    }

    // Use Prisma DateTime comparisons (SQLite stores Prisma DateTimes as epoch ms, not ISO strings)
    const now = new Date();
    const announcements = await prisma.announcement.findMany({
      where: {
        isActive: true,
        startsAt: { lte: now },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          { OR: [{ targetRole: null }, { targetRole: user.role }] },
        ],
        dismissals: {
          none: { userId },
        },
      },
      select: {
        id: true,
        title: true,
        content: true,
        type: true,
        priority: true,
        createdAt: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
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
    console.error('Get active announcements error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/announcements/:id/dismiss
 * Dismiss an announcement for the current user
 */
router.post('/:id/dismiss', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const announcementId = req.params.id;

    // Check if announcement exists
    const announcement = await prisma.announcement.findUnique({
      where: { id: announcementId },
    });

    if (!announcement) {
      res.status(404).json({ error: 'Announcement not found' });
      return;
    }

    // Create dismissal (upsert to handle race conditions)
    await prisma.announcementDismissal.upsert({
      where: {
        announcementId_userId: {
          announcementId,
          userId,
        },
      },
      update: {},
      create: {
        announcementId,
        userId,
      },
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Dismiss announcement error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
