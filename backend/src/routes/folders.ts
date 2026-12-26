import { Prisma } from '@prisma/client';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';

const router = Router();

// All routes require authentication
router.use(authenticate);

/**
 * GET /api/folders
 * Get all folders for the authenticated user
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const folders = await prisma.folder.findMany({
      where: { userId: req.user!.userId },
      include: {
        subscriptions: {
          where: { userId: req.user!.userId },
          include: {
            feed: {
              select: {
                id: true,
                title: true,
                url: true,
                imageUrl: true,
                description: true,
              },
            },
          },
        },
        children: {
          where: { userId: req.user!.userId },
        },
        _count: {
          select: {
            subscriptions: true,
          },
        },
      },
      orderBy: [
        { parentId: 'asc' }, // Root folders first
        { name: 'asc' },
      ],
    });

    // Compute unread counts for all folder subscriptions in a single grouped query (no N+1)
    const allFeedIds = Array.from(
      new Set(folders.flatMap(f => f.subscriptions.map(sub => sub.feed.id)))
    );
    const unreadMap = new Map<string, number>();
    if (allFeedIds.length > 0) {
      const rows = await prisma.$queryRaw<Array<{ feedId: string; unreadCount: bigint | number }>>`
        SELECT a.feedId AS feedId, COUNT(*) AS unreadCount
        FROM articles a
        LEFT JOIN read_articles r ON r.articleId = a.id AND r.userId = ${req.user!.userId}
        WHERE a.feedId IN (${Prisma.join(allFeedIds)})
          AND a.archivedAt IS NULL
          AND r.id IS NULL
        GROUP BY a.feedId
      `;
      for (const row of rows) {
        unreadMap.set(row.feedId, Number(row.unreadCount));
      }
    }

    const foldersWithUnread = folders.map(folder => {
      const subscriptionsWithUnread = folder.subscriptions.map(sub => ({
        ...sub,
        unreadCount: unreadMap.get(sub.feed.id) ?? 0,
      }));
      const folderUnreadCount = subscriptionsWithUnread.reduce(
        (sum, sub) => sum + sub.unreadCount,
        0
      );
      return {
        ...folder,
        subscriptions: subscriptionsWithUnread,
        unreadCount: folderUnreadCount,
      };
    });

    res.json(foldersWithUnread);
  } catch (error) {
    console.error('Get folders error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/folders
 * Create a new folder
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      name: z.string().min(1).max(100),
      parentId: z.string().uuid().optional(),
    });

    const data = schema.parse(req.body);

    // Verify parent folder exists and belongs to user if parentId is provided
    if (data.parentId) {
      const parentFolder = await prisma.folder.findFirst({
        where: {
          id: data.parentId,
          userId: req.user!.userId,
        },
      });

      if (!parentFolder) {
        res.status(404).json({ error: 'Parent folder not found' });
        return;
      }
    }

    const folder = await prisma.folder.create({
      data: {
        name: data.name,
        parentId: data.parentId,
        userId: req.user!.userId,
      },
      include: {
        subscriptions: {
          include: {
            feed: {
              select: {
                id: true,
                title: true,
                url: true,
                imageUrl: true,
              },
            },
          },
        },
        children: true,
        _count: {
          select: {
            subscriptions: true,
          },
        },
      },
    });

    res.status(201).json(folder);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Create folder error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/folders/:id
 * Update a folder
 */
router.patch('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      name: z.string().min(1).max(100).optional(),
      parentId: z.string().uuid().nullable().optional(),
    });

    const data = schema.parse(req.body);

    // Verify folder exists and belongs to user
    const existingFolder = await prisma.folder.findFirst({
      where: {
        id: req.params.id,
        userId: req.user!.userId,
      },
    });

    if (!existingFolder) {
      res.status(404).json({ error: 'Folder not found' });
      return;
    }

    // Verify parent folder exists and belongs to user if parentId is provided
    if (data.parentId) {
      const parentFolder = await prisma.folder.findFirst({
        where: {
          id: data.parentId,
          userId: req.user!.userId,
        },
      });

      if (!parentFolder) {
        res.status(404).json({ error: 'Parent folder not found' });
        return;
      }

      // Prevent circular references (folder can't be its own parent or descendant)
      if (data.parentId === req.params.id) {
        res.status(400).json({ error: 'Folder cannot be its own parent' });
        return;
      }
    }

    const folder = await prisma.folder.update({
      where: { id: req.params.id },
      data: {
        ...(data.name && { name: data.name }),
        ...(data.parentId !== undefined && { parentId: data.parentId }),
      },
      include: {
        subscriptions: {
          include: {
            feed: {
              select: {
                id: true,
                title: true,
                url: true,
                imageUrl: true,
              },
            },
          },
        },
        children: true,
        _count: {
          select: {
            subscriptions: true,
          },
        },
      },
    });

    res.json(folder);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update folder error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/folders/:id
 * Delete a folder (moves subscriptions to root level)
 */
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    // Verify folder exists and belongs to user
    const folder = await prisma.folder.findFirst({
      where: {
        id: req.params.id,
        userId: req.user!.userId,
      },
      include: {
        subscriptions: true,
        children: true,
      },
    });

    if (!folder) {
      res.status(404).json({ error: 'Folder not found' });
      return;
    }

    // Use transaction to move subscriptions and children, then delete folder
    await prisma.$transaction(async (tx) => {
      // Move all subscriptions in this folder belonging to this user to root level (folderId = null)
      await tx.subscription.updateMany({
        where: { folderId: req.params.id, userId: req.user!.userId },
        data: { folderId: null },
      });

      // Move all child folders belonging to this user to root level (parentId = null)
      await tx.folder.updateMany({
        where: { parentId: req.params.id, userId: req.user!.userId },
        data: { parentId: null },
      });

      // Delete the folder
      await tx.folder.delete({
        where: { id: req.params.id },
      });
    });

    res.status(204).send();
  } catch (error) {
    console.error('Delete folder error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/folders/:id/move-subscription
 * Move a subscription to a folder
 */
router.post('/:id/move-subscription', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      subscriptionId: z.string().uuid(),
    });

    const data = schema.parse(req.body);

    // Verify folder exists and belongs to user
    const folder = await prisma.folder.findFirst({
      where: {
        id: req.params.id,
        userId: req.user!.userId,
      },
    });

    if (!folder) {
      res.status(404).json({ error: 'Folder not found' });
      return;
    }

    // Verify subscription exists and belongs to user
    const subscription = await prisma.subscription.findFirst({
      where: {
        id: data.subscriptionId,
        userId: req.user!.userId,
      },
    });

    if (!subscription) {
      res.status(404).json({ error: 'Subscription not found' });
      return;
    }

    // Move subscription to folder
    await prisma.subscription.update({
      where: { id: data.subscriptionId },
      data: { folderId: req.params.id },
    });

    res.status(204).send();
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Move subscription error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/folders/remove-subscription
 * Remove a subscription from its folder (move to root level)
 */
router.post('/remove-subscription', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      subscriptionId: z.string().uuid(),
    });

    const data = schema.parse(req.body);

    // Verify subscription exists and belongs to user
    const subscription = await prisma.subscription.findFirst({
      where: {
        id: data.subscriptionId,
        userId: req.user!.userId,
      },
    });

    if (!subscription) {
      res.status(404).json({ error: 'Subscription not found' });
      return;
    }

    // Move subscription to root level
    await prisma.subscription.update({
      where: { id: data.subscriptionId },
      data: { folderId: null },
    });

    res.status(204).send();
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Remove subscription error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;