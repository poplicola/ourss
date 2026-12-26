import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';

const router = Router();

// All routes require authentication
router.use(authenticate);

/**
 * POST /api/push/register
 * Register or update a device token for push notifications
 */
router.post('/register', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      token: z.string().min(1),
    });

    const { token } = schema.parse(req.body);

    // A phone belongs to whoever is signed in on it now. Take its address off
    // any other account first (someone may have signed out while offline), or
    // their notifications would land on this person's phone.
    await prisma.user.updateMany({
      where: { pushToken: token, id: { not: req.user!.userId } },
      data: { pushToken: null },
    });

    // Update user's push token
    await prisma.user.update({
      where: { id: req.user!.userId },
      data: { pushToken: token },
    });

    console.log(`📱 Push token registered for user ${req.user!.username}: ${token.substring(0, 20)}...`);

    res.status(200).json({ success: true, message: 'Push token registered' });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Register push token error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/push/unregister
 * Remove push token (e.g., on logout)
 */
router.delete('/unregister', async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.user.update({
      where: { id: req.user!.userId },
      data: { pushToken: null },
    });

    console.log(`📱 Push token unregistered for user ${req.user!.username}`);

    res.status(200).json({ success: true, message: 'Push token unregistered' });
  } catch (error) {
    console.error('Unregister push token error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
