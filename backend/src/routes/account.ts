import rateLimit from 'express-rate-limit';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import fs from 'fs/promises';
import path from 'path';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { verifyPassword } from '../utils/auth';
import { io } from '../index';
import { escapeEmailHtml, verifyEmailUnsubscribeToken } from '../services/emailLayout';

const router = Router();
// Password-confirmed deletion remains available when moderation has revoked all
// sessions. This endpoint grants no read access and never creates a login session.
router.post('/delete-with-password', rateLimit({ windowMs: 3600000, limit: 5 }), async (req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store');
  const input = z.object({ usernameOrEmail: z.string().min(1).max(320), password: z.string().min(1).max(1024), confirmed: z.literal(true) }).safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: 'Enter your account, password and deletion confirmation.' }); return; }
  try {
    const user = await prisma.user.findFirst({ where: { OR: [{ username: input.data.usernameOrEmail }, { email: input.data.usernameOrEmail }] } });
    if (!user || !await verifyPassword(input.data.password, user.password)) { res.status(403).json({ error: 'Account or password is incorrect.' }); return; }
    req.user = { userId: user.id, username: user.username, isAdmin: user.isAdmin, role: user.role };
    await deleteAccount(req, res);
  } catch { res.status(500).json({ error: 'Unable to delete account.' }); }
});
// One-click HMAC-signed email unsubscribe (no login required, RFC 8058 friendly).
async function handleEmailUnsubscribe(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const rawToken = typeof req.query.token === 'string'
    ? req.query.token
    : typeof req.body?.token === 'string'
      ? req.body.token
      : '';
  const verified = rawToken ? verifyEmailUnsubscribeToken(rawToken) : null;
  if (!verified) {
    res.status(400).type('html').send('<!doctype html><meta charset="utf-8"><body style="font-family:system-ui,sans-serif;max-width:460px;margin:48px auto;padding:24px;background:#FAFAF7;color:#0B0B0F;border:1px solid #0B0B0F"><h1>Link expired or invalid</h1><p>Open Settings inside ourss to adjust your email preferences.</p></body>');
    return;
  }

  try {
    const { userId, category } = verified;
    let label = 'email notifications';
    if (category === 'digests' || category === 'all') {
      await prisma.userDigestPreferences.upsert({
        where: { userId },
        update: { emailDigests: false },
        create: { userId, enabled: true, digestType: 'personal', emailDigests: false },
      });
      label = category === 'all' ? 'all optional emails' : 'weekly Table & digest emails';
    }
    if (category === 'activity' || category === 'all') {
      await prisma.user.update({
        where: { id: userId },
        data: { emailActivityNotifications: false, emailActivityFrequency: 'off' },
      }).catch(() => undefined);
      if (category === 'activity') label = '@mention and reply emails';
    }
    if (category === 'onboarding' || category === 'all') {
      await prisma.user.update({
        where: { id: userId },
        data: { emailOnboarding: false },
      }).catch(() => undefined);
      if (category === 'onboarding') label = 'orientation emails';
    }

    if (req.method === 'POST') {
      res.status(200).json({ unsubscribed: true, category });
      return;
    }

    res.status(200).type('html').send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Preferences updated · ourss</title></head>
<body style="margin:0;padding:48px 16px;background:#F0F0EB;color:#0B0B0F;font-family:-apple-system,BlinkMacSystemFont,Inter,sans-serif">
  <main style="max-width:480px;margin:0 auto;background:#FAFAF7;border:1px solid #0B0B0F;padding:28px">
    <div style="font-family:ui-monospace,Menlo,monospace;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#4A4D56;margin-bottom:8px">ourss · email preferences</div>
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.2">Done — ${escapeEmailHtml(label)} are off.</h1>
    <p style="margin:0 0 20px;color:#3A3A40;line-height:1.6">You won&rsquo;t receive those anymore. You can turn them back on anytime under Settings &rarr; Preferences.</p>
    <a href="/settings" style="display:inline-block;padding:10px 16px;background:#0B0B0F;color:#FAFAF7;text-decoration:none;font-family:ui-monospace,Menlo,monospace;font-size:12px;letter-spacing:.06em;text-transform:uppercase">Open Settings &rarr;</a>
  </main>
</body></html>`);
  } catch (err) {
    console.error('Unsubscribe error:', err);
    res.status(500).json({ error: 'Unable to update email preferences.' });
  }
}
router.get('/email-unsubscribe', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 }), handleEmailUnsubscribe);
router.post('/email-unsubscribe', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 }), handleEmailUnsubscribe);

router.use(authenticate);
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

const sensitiveActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

router.post('/transfer-admin', sensitiveActionLimiter, async (req: Request, res: Response): Promise<void> => {
  const input = z.object({ password: z.string().min(1).max(1024), successorId: z.string().uuid() }).safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: 'Choose a member and enter your password.' }); return; }
  if (!req.user!.isAdmin || input.data.successorId === req.user!.userId) { res.status(403).json({ error: 'Choose another member as the administrator.' }); return; }
  try {
    const owner = await prisma.user.findUnique({ where: { id: req.user!.userId } });
    if (!owner || !await verifyPassword(input.data.password, owner.password)) { res.status(403).json({ error: 'Password is incorrect.' }); return; }
    const successor = await prisma.user.findFirst({ where: { id: input.data.successorId, suspended: false } });
    if (!successor) { res.status(400).json({ error: 'Choose an active community member.' }); return; }
    await prisma.user.update({ where: { id: successor.id }, data: { isAdmin: true, role: 'admin' } });
    res.status(204).send();
  } catch { res.status(500).json({ error: 'Unable to transfer administration.' }); }
});

router.get('/export', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const data = await prisma.$transaction(async tx => ({
      profile: await tx.user.findUnique({ where: { id: userId }, select: {
        id: true, username: true, email: true, displayName: true, bio: true, avatar: true,
        colorTheme: true, defaultPublicShares: true, createdAt: true,
      } }),
      subscriptions: await tx.subscription.findMany({ where: { userId }, include: { feed: { select: { url: true, title: true } } } }),
      blocks: await tx.userBlock.findMany({ where: { userId } }),
      reports: await tx.contentReport.findMany({ where: { reporterId: userId }, select: { id: true, targetType: true, targetId: true, reason: true, status: true, createdAt: true, resolvedAt: true } }),
      folders: await tx.folder.findMany({ where: { userId } }),
      readArticles: await tx.readArticle.findMany({ where: { userId }, include: { article: { select: { url: true, title: true } } } }),
      likes: await tx.like.findMany({ where: { userId }, include: { article: { select: { url: true, title: true } } } }),
      shares: await tx.share.findMany({ where: { userId }, include: { article: { select: { url: true, title: true } } } }),
      comments: await tx.comment.findMany({ where: { userId }, include: { article: { select: { url: true, title: true } } } }),
      follows: await tx.friendship.findMany({ where: { followerId: userId }, select: { following: { select: { username: true } } } }),
      digests: await tx.digest.findMany({ where: { userId } }),
      digestPreferences: await tx.userDigestPreferences.findUnique({ where: { userId } }),
      collaborativeSections: await tx.collaborativePostSection.findMany({ where: { authorId: userId } }),
    }), { timeout: 30000 });
    res.setHeader('Content-Disposition', 'attachment; filename="ourss-account.json"');
    res.json({ format: 'ourss-account', version: 1, exportedAt: new Date().toISOString(), ...data });
  } catch (error) {
    console.error('Account export failed:', error);
    res.status(500).json({ error: 'Unable to export account' });
  }
});

export async function deleteUserWithCleanup(userId: string, preventLastAdmin = true): Promise<'deleted' | 'last-admin' | 'not-found'> {
  const result = await prisma.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, isAdmin: true } });
    if (!user) return 'not-found' as const;
    if (preventLastAdmin && user.isAdmin && await tx.user.count({ where: { isAdmin: true } }) <= 1) return 'last-admin' as const;
    // Folders have no FK to User in the legacy schema. Announcements restrict deletion.
    await tx.folder.deleteMany({ where: { userId } });
    await tx.announcement.deleteMany({ where: { createdById: userId } });
    // Keep used invite timestamps so deleting a user cannot resurrect their invite.
    await tx.userBlock.deleteMany({ where: { OR: [{ userId }, { blockedUserId: userId }] } });
    await tx.contentReport.deleteMany({ where: { OR: [{ reporterId: userId }, { targetUserId: userId }] } });
    await tx.contentReport.updateMany({ where: { resolvedBy: userId }, data: { resolvedBy: null } });
    await tx.user.delete({ where: { id: userId } });
    return 'deleted' as const;
  });
  if (result !== 'deleted') return result;

  io.in(`user:${userId}`).disconnectSockets();
  // Remove every avatar version owned by this UUID; never trust a stored URL as a path.
  const avatarDir = path.resolve(__dirname, '../../uploads/avatars');
  try {
    for (const file of await fs.readdir(avatarDir)) {
      if (file.startsWith(`${userId}-`) && file === path.basename(file)) await fs.unlink(path.join(avatarDir, file));
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('Account avatar cleanup failed', error);
  }
  return 'deleted';
}

async function deleteAccount(req: Request, res: Response): Promise<void> {
  try {
    const { password } = z.object({ password: z.string().min(1).max(1024) }).parse(req.body);
    const userId = req.user!.userId;
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !await verifyPassword(password, user.password)) {
      res.status(403).json({ error: 'Password is incorrect' }); return;
    }
    const result = await deleteUserWithCleanup(userId, true);
    if (result === 'last-admin') {
      res.status(409).json({ error: 'Transfer administration to another member before deleting the last administrator.' }); return;
    }
    res.status(204).send();
  } catch (error) {
    if (error instanceof z.ZodError) { res.status(400).json({ error: 'Password is required' }); return; }
    console.error('Account deletion failed:', error);
    res.status(500).json({ error: 'Unable to delete account' });
  }
}
router.delete('/', sensitiveActionLimiter, deleteAccount);

export default router;
