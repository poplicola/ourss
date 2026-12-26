import { Router, Request, Response } from 'express';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { canAccessArticle } from './articles';

const router = Router();

// All routes require authentication
router.use(authenticate);

/**
 * GET /api/articles/:articleId/subscription
 * Check if user is subscribed to article comment notifications
 */
router.get('/articles/:articleId/subscription', async (req: Request, res: Response): Promise<void> => {
  try {
    const { articleId } = req.params;

    const access = await canAccessArticle(req.user!.userId, articleId);
    if (access === 'not-found') {
      res.status(404).json({ error: 'Article not found' });
      return;
    }
    if (access === 'forbidden') {
      res.status(403).json({ error: 'No access to this article' });
      return;
    }

    // Check subscription status
    const subscription = await prisma.articleSubscription.findUnique({
      where: {
        userId_articleId: {
          userId: req.user!.userId,
          articleId: articleId,
        },
      },
    });

    res.json({ subscribed: !!subscription });
  } catch (error) {
    console.error('Check subscription status error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/articles/:articleId/subscribe
 * Subscribe to article comment notifications
 */
router.post('/articles/:articleId/subscribe', async (req: Request, res: Response): Promise<void> => {
  try {
    const { articleId } = req.params;

    const access = await canAccessArticle(req.user!.userId, articleId);
    if (access === 'not-found') {
      res.status(404).json({ error: 'Article not found' });
      return;
    }
    if (access === 'forbidden') {
      res.status(403).json({ error: 'No access to this article' });
      return;
    }

    // Create subscription (upsert to handle duplicates)
    await prisma.articleSubscription.upsert({
      where: {
        userId_articleId: {
          userId: req.user!.userId,
          articleId: articleId,
        },
      },
      update: {}, // No update needed if already exists
      create: {
        userId: req.user!.userId,
        articleId: articleId,
      },
    });

    res.status(201).json({ message: 'Subscribed to article comments' });
  } catch (error) {
    console.error('Subscribe to article error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/articles/:articleId/unsubscribe
 * Unsubscribe from article comment notifications
 */
router.delete('/articles/:articleId/unsubscribe', async (req: Request, res: Response): Promise<void> => {
  try {
    const { articleId } = req.params;

    // Delete subscription if it exists
    await prisma.articleSubscription.deleteMany({
      where: {
        userId: req.user!.userId,
        articleId: articleId,
      },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Unsubscribe from article error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
