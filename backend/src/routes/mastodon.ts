/**
 * Mastodon OAuth Routes
 *
 * Handles connecting and disconnecting Mastodon accounts for auto-posting.
 */

import { Router, Request, Response } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { authenticate } from '../middleware/auth';
import {
  registerApp,
  getAuthorizationUrl,
  exchangeCodeForToken,
  verifyCredentials,
  validateInstance,
  normalizeMastodonInstance,
} from '../services/mastodonService';
import { encryptSecret } from '../services/settingsService';

const router = Router();

// Store pending OAuth states (in production, use Redis or DB)
// Maps state -> { userId, instance, clientId, clientSecret }
const pendingOAuth = new Map<string, {
  userId: string;
  instance: string;
  clientId: string;
  clientSecret: string;
  createdAt: number;
}>();

// Clean up old pending states every 5 minutes
setInterval(() => {
  const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
  for (const [state, data] of pendingOAuth.entries()) {
    if (data.createdAt < fiveMinutesAgo) {
      pendingOAuth.delete(state);
    }
  }
}, 5 * 60 * 1000);

/**
 * POST /api/mastodon/connect
 * Start OAuth flow - registers app on instance and returns auth URL
 */
router.post('/connect', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      instance: z.string().min(1).max(100),
    });

    const { instance } = schema.parse(req.body);

    // Clean up and strictly validate the instance hostname (prevents SSRF)
    const cleanInstance = normalizeMastodonInstance(instance);
    if (!cleanInstance) {
      res.status(400).json({ error: 'Invalid Mastodon instance hostname. Enter a domain like mastodon.social.' });
      return;
    }

    // Validate instance is a Mastodon-compatible server
    const isValid = await validateInstance(cleanInstance);
    if (!isValid) {
      res.status(400).json({ error: 'Invalid Mastodon instance. Please check the URL and try again.' });
      return;
    }

    // Check if user already has Mastodon connected
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: { mastodonInstance: true },
    });

    if (user?.mastodonInstance) {
      res.status(400).json({ error: 'Mastodon account already connected. Disconnect first to connect a different account.' });
      return;
    }

    // Register our app on the instance
    const app = await registerApp(cleanInstance);

    // Generate state token for CSRF protection
    const state = crypto.randomBytes(32).toString('hex');

    // Store pending OAuth data
    pendingOAuth.set(state, {
      userId: req.user!.userId,
      instance: cleanInstance,
      clientId: app.client_id,
      clientSecret: app.client_secret,
      createdAt: Date.now(),
    });

    // Get authorization URL
    const authUrl = getAuthorizationUrl(cleanInstance, app.client_id, state);

    res.json({ authUrl });
  } catch (error) {
    console.error('Mastodon connect error:', error);
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Invalid instance URL' });
    } else {
      res.status(500).json({ error: 'Failed to connect to Mastodon instance' });
    }
  }
});

/**
 * GET /api/mastodon/callback
 * OAuth callback - exchanges code for token and saves to user
 */
router.get('/callback', async (req: Request, res: Response): Promise<void> => {
  try {
    const { code, state, error, error_description } = req.query;

    // Handle OAuth errors
    if (error) {
      console.error('Mastodon OAuth error:', error, error_description);
      res.redirect(`${env.FRONTEND_URL || env.BASE_URL}/settings?mastodon=error&message=${encodeURIComponent(String(error_description || error))}`);
      return;
    }

    if (!code || !state || typeof code !== 'string' || typeof state !== 'string') {
      res.redirect(`${env.FRONTEND_URL || env.BASE_URL}/settings?mastodon=error&message=Invalid%20callback`);
      return;
    }

    // Get pending OAuth data
    const oauthData = pendingOAuth.get(state);
    if (!oauthData) {
      res.redirect(`${env.FRONTEND_URL || env.BASE_URL}/settings?mastodon=error&message=Session%20expired`);
      return;
    }

    // Clean up the state
    pendingOAuth.delete(state);

    // Exchange code for token
    const tokenData = await exchangeCodeForToken(
      oauthData.instance,
      oauthData.clientId,
      oauthData.clientSecret,
      code
    );

    // Verify the token works
    const account = await verifyCredentials(oauthData.instance, tokenData.access_token);
    if (!account) {
      res.redirect(`${env.FRONTEND_URL || env.BASE_URL}/settings?mastodon=error&message=Failed%20to%20verify%20account`);
      return;
    }

    // Save to user (encrypt access token at rest)
    await prisma.user.update({
      where: { id: oauthData.userId },
      data: {
        mastodonInstance: oauthData.instance,
        mastodonAccessToken: encryptSecret(tokenData.access_token),
        mastodonAutoPost: true, // Enable auto-post by default
      },
    });

    console.log(`User ${oauthData.userId} connected Mastodon: @${account.acct}@${oauthData.instance}`);

    res.redirect(`${env.FRONTEND_URL || env.BASE_URL}/settings?mastodon=success`);
  } catch (error) {
    console.error('Mastodon callback error:', error);
    res.redirect(`${env.FRONTEND_URL || env.BASE_URL}/settings?mastodon=error&message=Connection%20failed`);
  }
});

/**
 * DELETE /api/mastodon/disconnect
 * Disconnect Mastodon account
 */
router.delete('/disconnect', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: { mastodonInstance: true, mastodonAccessToken: true },
    });

    if (!user?.mastodonInstance) {
      res.status(400).json({ error: 'No Mastodon account connected' });
      return;
    }

    // Clear Mastodon data
    await prisma.user.update({
      where: { id: req.user!.userId },
      data: {
        mastodonInstance: null,
        mastodonAccessToken: null,
        mastodonAutoPost: false,
      },
    });

    // Note: We could try to revoke the token on Mastodon, but it's not critical
    // The token will just become orphaned

    res.json({ success: true });
  } catch (error) {
    console.error('Mastodon disconnect error:', error);
    res.status(500).json({ error: 'Failed to disconnect Mastodon account' });
  }
});

/**
 * PATCH /api/mastodon/settings
 * Update Mastodon settings (auto-post toggle)
 */
router.patch('/settings', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      autoPost: z.boolean(),
    });

    const { autoPost } = schema.parse(req.body);

    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: { mastodonInstance: true },
    });

    if (!user?.mastodonInstance) {
      res.status(400).json({ error: 'No Mastodon account connected' });
      return;
    }

    await prisma.user.update({
      where: { id: req.user!.userId },
      data: {
        mastodonAutoPost: autoPost,
      },
    });

    res.json({ success: true, autoPost });
  } catch (error) {
    console.error('Mastodon settings error:', error);
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Invalid settings' });
    } else {
      res.status(500).json({ error: 'Failed to update settings' });
    }
  }
});

/**
 * GET /api/mastodon/status
 * Get current Mastodon connection status
 */
router.get('/status', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: {
        mastodonInstance: true,
        mastodonAutoPost: true,
        mastodonAccessToken: true,
      },
    });

    if (!user?.mastodonInstance || !user?.mastodonAccessToken) {
      res.json({ connected: false });
      return;
    }

    // Optionally verify the token is still valid
    const account = await verifyCredentials(user.mastodonInstance, user.mastodonAccessToken);

    if (!account) {
      // Token is invalid, clear it
      await prisma.user.update({
        where: { id: req.user!.userId },
        data: {
          mastodonInstance: null,
          mastodonAccessToken: null,
          mastodonAutoPost: false,
        },
      });

      res.json({ connected: false, error: 'Token expired' });
      return;
    }

    res.json({
      connected: true,
      instance: user.mastodonInstance,
      username: account.acct,
      autoPost: user.mastodonAutoPost,
    });
  } catch (error) {
    console.error('Mastodon status error:', error);
    res.status(500).json({ error: 'Failed to get Mastodon status' });
  }
});

export default router;
