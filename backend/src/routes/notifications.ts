import { excludedUsers } from '../services/moderationService';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import {
  resetAllEmailCooldownsForUser,
  resetArticleEmailCooldown,
} from '../services/lifecycleEmailService';

const router = Router();

// All routes require authentication
router.use(authenticate);

/**
 * GET /api/notifications
 * Get user's notifications
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      limit: z.string().transform(val => parseInt(val, 10)).prefault('20'),
      offset: z.string().transform(val => parseInt(val, 10)).prefault('0'),
      unreadOnly: z.string().transform(val => val === 'true').optional(),
    });

    const params = schema.parse(req.query);

    const excluded = await excludedUsers(req.user!.userId);
    const where: any = { userId: req.user!.userId, fromUserId: { notIn: excluded } };
    if (params.unreadOnly) {
      where.read = false;
    }

    const notifications = await prisma.notification.findMany({
      where,
      include: {
        fromUser: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
        share: {
          include: {
            article: {
              select: {
                id: true,
                title: true,
              },
            },
          },
        },
        comment: {
          include: {
            article: {
              select: {
                id: true,
                title: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(params.limit, 50),
      skip: params.offset,
    });

    // Get unread count
    const unreadCount = await prisma.notification.count({
      where: {
        userId: req.user!.userId,
        read: false,
        fromUserId: { notIn: excluded },
      },
    });

    res.json({ notifications, unreadCount });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get notifications error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/notifications/:id/read
 * Mark a notification as read
 */
router.post('/:id/read', async (req: Request, res: Response): Promise<void> => {
  try {
    const notification = await prisma.notification.findUnique({
      where: { id: req.params.id },
      include: {
        comment: { select: { articleId: true } },
        share: { select: { articleId: true } },
      },
    });

    if (!notification) {
      res.status(404).json({ error: 'Notification not found' });
      return;
    }

    if (notification.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    await prisma.notification.update({
      where: { id: req.params.id },
      data: { read: true },
    });

    const articleId = notification.comment?.articleId || notification.share?.articleId;
    if (articleId) {
      resetArticleEmailCooldown(req.user!.userId, articleId);
    }

    res.status(204).send();
  } catch (error) {
    console.error('Mark notification read error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/notifications/mark-all-read
 * Mark all notifications as read
 */
router.post('/mark-all-read', async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.notification.updateMany({
      where: {
        userId: req.user!.userId,
        read: false,
      },
      data: { read: true },
    });

    resetAllEmailCooldownsForUser(req.user!.userId);

    res.status(204).send();
  } catch (error) {
    console.error('Mark all notifications read error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;