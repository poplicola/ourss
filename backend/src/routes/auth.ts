import { prohibitedContent, mobileSafetyConfigured } from '../services/contentPolicy';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import multer from 'multer';
import path from 'path';
import fs from 'fs/promises';
import crypto from 'crypto';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { hashPassword, verifyPassword } from '../utils/auth';
import { authenticate } from '../middleware/auth';
import { createSession, renewSession } from '../services/sessionService';
import { isEmailReady, sendPasswordResetEmail } from '../services/emailService';
import { triggerWelcomeEmailForNewUser } from '../services/lifecycleEmailService';
import { DEMO_GUEST } from '../services/demo';
import rateLimit from 'express-rate-limit';
import { io } from '../index';

const router = Router();
router.use(['/login', '/register', '/refresh', '/forgot-password', '/reset-password', '/demo', '/password'], rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
}));
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

const REFRESH_COOKIE = 'ourss_refresh';
const REFRESH_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function getRefreshCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === REFRESH_COOKIE) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

function setRefreshCookie(res: Response, refreshToken: string): void {
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: REFRESH_COOKIE_MAX_AGE_MS,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/auth',
  });
}

router.post('/refresh', async (req: Request, res: Response): Promise<void> => {
  try {
    const rawToken = typeof req.body?.refreshToken === 'string' && req.body.refreshToken.length > 0
      ? req.body.refreshToken
      : getRefreshCookie(req);
    const { refreshToken } = z.object({ refreshToken: z.string().regex(/^[a-f0-9]{64}$/) }).parse({ refreshToken: rawToken });
    const session = await renewSession(refreshToken);
    if (!session) {
      clearRefreshCookie(res);
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }
    setRefreshCookie(res, session.refreshToken);
    res.json(session);
  } catch (error) {
    res.status(error instanceof z.ZodError ? 401 : 500).json({ error: 'Unable to renew session' });
  }
});

/**
 * POST /api/auth/demo
 * Demo mode only: signs the visitor in as the shared read-only guest.
 */
router.post('/demo', async (_req: Request, res: Response): Promise<void> => {
  if (!env.DEMO_MODE) { res.status(404).json({ error: 'Not found' }); return; }
  try {
    const user = await prisma.user.findUnique({ where: { username: DEMO_GUEST } });
    if (!user) { res.status(503).json({ error: 'The demo is not ready yet.' }); return; }
    const session = await createSession(user.id, 'Demo visitor');
    setRefreshCookie(res, session.refreshToken);
    res.json({
      user: {
        id: user.id, username: user.username, email: user.email, displayName: user.displayName,
        avatar: user.avatar, bio: user.bio, isAdmin: false, role: 'user',
        hasSeenWelcomeTour: true, hasSeenMastodonFeature: true,
        colorTheme: user.colorTheme, defaultPublicShares: user.defaultPublicShares,
      },
      ...session,
    });
  } catch (error) {
    console.error('Demo sign-in error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/sessions', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const sessions = await prisma.deviceSession.findMany({
      where: { userId: req.user!.userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, label: true, createdAt: true, expiresAt: true }, orderBy: { createdAt: 'desc' },
    });
    res.json({ sessions: sessions.map(session => ({ ...session, current: session.id === req.user!.sessionId })) });
  } catch { res.status(500).json({ error: 'Unable to list sessions' }); }
});

router.delete('/sessions/:id', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const revoked = await prisma.deviceSession.updateMany({ where: { id: req.params.id, userId: req.user!.userId }, data: { revokedAt: new Date() } });
    if (revoked.count) io.in(`session:${req.params.id}`).disconnectSockets();
    res.status(204).send();
  } catch { res.status(500).json({ error: 'Unable to revoke session' }); }
});

router.post('/logout', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    if (req.user!.sessionId) {
      await prisma.deviceSession.updateMany({ where: { id: req.user!.sessionId, userId: req.user!.userId }, data: { revokedAt: new Date() } });
    } else {
      // Legacy JWTs have no per-device ID; invalidate all legacy sessions.
      await prisma.user.update({ where: { id: req.user!.userId }, data: { tokenVersion: { increment: 1 } } });
    }
    io.in(req.user!.sessionId ? `session:${req.user!.sessionId}` : `user:${req.user!.userId}`).disconnectSockets();
    clearRefreshCookie(res);
    res.status(204).send();
  } catch { res.status(500).json({ error: 'Unable to sign out' }); }
});

// Configure multer for avatar uploads (in-memory so we can verify magic bytes before saving)
function detectImageExtension(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return 'png';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) return 'webp';
  return null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
  },
  fileFilter: (_req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only JPEG, PNG, and WebP are allowed.'));
    }
  },
});

// Validation schemas
// Each rule carries the sentence the sign-up form shows when it is broken.
const USERNAME_RULE = 'Username must be 3 to 20 characters: letters, numbers, hyphens and underscores only.';
const registerSchema = z.object({
  username: z.string().trim().min(3, USERNAME_RULE).max(20, USERNAME_RULE).regex(/^[a-zA-Z0-9_-]+$/, USERNAME_RULE),
  email: z.string().trim().email("That email address doesn't look right."),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
  displayName: z.string().max(50, 'Display name can be at most 50 characters.').optional(),
  inviteCode: z.string().min(1, 'Enter your invite code.'),
  acceptedRules: z.boolean().optional(),
});

const loginSchema = z.object({
  usernameOrEmail: z.string(),
  password: z.string(),
});

/**
 * POST /api/auth/register
 * Register a new user
 */
router.post('/register', async (req: Request, res: Response): Promise<void> => {
  try {
    // Persisted administrator settings take precedence over install defaults.
    const instance = await prisma.instance.findFirst();
    const maxUsers = instance?.maxUsers ?? env.MAX_USERS;
    if (!(instance?.allowRegistration ?? env.ALLOW_REGISTRATION)) {
      res.status(403).json({ error: 'Registration is currently disabled' });
      return;
    }

    // Check max users limit
    if (maxUsers > 0) {
      const userCount = await prisma.user.count();
      if (userCount >= maxUsers) {
        res.status(403).json({ error: 'Maximum user limit reached' });
        return;
      }
    }

    // Validate request body
    const validatedData = registerSchema.parse(req.body);
    if (mobileSafetyConfigured && !validatedData.acceptedRules) { res.status(400).json({ error: 'Accept the community rules before creating an account.' }); return; }
    if (prohibitedContent(`${validatedData.username} ${validatedData.displayName || ''}`)) { res.status(422).json({ error: 'This profile conflicts with the community content rules.' }); return; }

    // Validate invite code
    const inviteCode = await prisma.inviteCode.findUnique({
      where: { code: validatedData.inviteCode },
    });

    if (!inviteCode) {
      res.status(400).json({ error: 'Invalid invite code' });
      return;
    }

    if (inviteCode.usedById || inviteCode.usedAt) {
      res.status(400).json({ error: 'This invite code has already been used' });
      return;
    }

    // Check if username or email already exists
    const existing = await prisma.user.findFirst({
      where: {
        OR: [
          { username: validatedData.username },
          { email: validatedData.email },
        ],
      },
    });

    if (existing) {
      res.status(409).json({
        error: existing.username === validatedData.username
          ? 'Username already taken'
          : 'Email already registered'
      });
      return;
    }

    const hashedPassword = await hashPassword(validatedData.password);
    const user = await prisma.$transaction(async tx => {
      // Claim the invitation and create the account in one transaction.
      const claim = await tx.inviteCode.updateMany({
        where: { id: inviteCode.id, usedAt: null, usedById: null }, data: { usedAt: new Date() },
      });
      if (claim.count !== 1) throw new Error('INVITE_USED');
      if (maxUsers > 0 && await tx.user.count() >= maxUsers) throw new Error('INSTANCE_FULL');
      const created = await tx.user.create({
        data: { username: validatedData.username, email: validatedData.email, password: hashedPassword,
          displayName: validatedData.displayName || validatedData.username },
        select: { id: true, username: true, email: true, displayName: true, isAdmin: true, role: true, createdAt: true },
      });
      await tx.inviteCode.update({ where: { id: inviteCode.id }, data: { usedById: created.id } });
      return created;
    });
    // Following is a member's choice; joining must not silently follow everyone.

    // Generate JWT token
    const session = await createSession(user.id, req.get('user-agent') || 'Ourss client');
    setRefreshCookie(res, session.refreshToken);

    // Optional Day 0 welcome email (no-op unless Resend + admin onboarding toggle are enabled)
    void triggerWelcomeEmailForNewUser(user.id).catch((err) =>
      console.error('Welcome email error:', err)
    );

    res.status(201).json({
      user,
      ...session,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      // Say which field is wrong; "Validation failed" left people guessing.
      res.status(400).json({ error: error.issues[0]?.message || 'Validation failed', details: error.issues });
      return;
    }
    if (error instanceof Error && ['INVITE_USED', 'INSTANCE_FULL'].includes(error.message)) {
      res.status(409).json({ error: 'Invitation unavailable or community full' }); return;
    }
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/auth/login
 * Login with username/email and password
 */
router.post('/login', async (req: Request, res: Response): Promise<void> => {
  try {
    const validatedData = loginSchema.parse(req.body);

    // Find user by username or email
    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { username: validatedData.usernameOrEmail },
          { email: validatedData.usernameOrEmail },
        ],
      },
    });

    if (!user || user.suspended) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    // Verify password
    const isValidPassword = await verifyPassword(validatedData.password, user.password);
    if (!isValidPassword) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    // Check if this is the first login
    const isFirstLogin = !user.firstLoginAt;

    if (isFirstLogin) {
      // Update firstLoginAt timestamp
      await prisma.user.update({
        where: { id: user.id },
        data: { firstLoginAt: new Date() },
      });
    }

    // Generate JWT token
    const session = await createSession(user.id, req.get('user-agent') || 'Ourss client');
    setRefreshCookie(res, session.refreshToken);

    res.json({
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        displayName: user.displayName,
        avatar: user.avatar,
        bio: user.bio,
        isAdmin: user.isAdmin,
        role: user.role,
        hasSeenWelcomeTour: user.hasSeenWelcomeTour,
        hasSeenMastodonFeature: user.hasSeenMastodonFeature,
        colorTheme: user.colorTheme,
        defaultPublicShares: user.defaultPublicShares,
      },
      ...session,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/auth/me
 * Get current user info (requires authentication)
 */
router.get('/me', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: {
        id: true,
        username: true,
        email: true,
        displayName: true,
        bio: true,
        avatar: true,
        isAdmin: true,
        role: true,
        hasSeenWelcomeTour: true,
        hasSeenMastodonFeature: true,
        colorTheme: true,
        defaultPublicShares: true,
        emailActivityNotifications: true,
        emailActivityFrequency: true,
        emailOnboarding: true,
        onboardingStepSent: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            subscriptions: true,
            followers: true,
            following: true,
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
    console.error('Get user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/auth/password
 * Update user password (requires authentication)
 */
router.patch('/password', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const passwordSchema = z.object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(8),
    });

    const { currentPassword, newPassword } = passwordSchema.parse(req.body);

    // Get current user with password
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // Verify current password
    const isValidCurrentPassword = await verifyPassword(currentPassword, user.password);
    if (!isValidCurrentPassword) {
      res.status(400).json({ error: 'Current password is incorrect' });
      return;
    }

    // Hash new password and update
    const hashedNewPassword = await hashPassword(newPassword);
    await prisma.user.update({
      where: { id: req.user!.userId },
      data: { password: hashedNewPassword, tokenVersion: { increment: 1 }, sessions: { deleteMany: {} } },
    });

    io.in(`user:${req.user!.userId}`).disconnectSockets();
    res.status(204).send();
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update password error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/auth/avatar
 * Upload user avatar (requires authentication)
 */
router.post('/avatar', authenticate, (_req, res, next) => { if (mobileSafetyConfigured) { res.status(422).json({ error: 'Custom avatars are unavailable while image moderation is not supported.' }); return; } next(); }, upload.single('avatar'), async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file || !req.file.buffer) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }

    const ext = detectImageExtension(req.file.buffer);
    if (!ext) {
      res.status(400).json({ error: 'Invalid image file. Only valid JPEG, PNG, and WebP images are allowed.' });
      return;
    }

    const avatarDir = path.resolve(__dirname, '../../uploads/avatars');
    await fs.mkdir(avatarDir, { recursive: true });

    const uniqueSuffix = crypto.randomBytes(16).toString('hex');
    const filename = `${req.user!.userId}-${uniqueSuffix}.${ext}`;
    const targetPath = path.join(avatarDir, filename);
    await fs.writeFile(targetPath, req.file.buffer);

    // Delete any previous avatar owned by this userId; never trust stored DB paths.
    try {
      for (const existing of await fs.readdir(avatarDir)) {
        if (existing !== filename && existing.startsWith(`${req.user!.userId}-`) && existing === path.basename(existing)) {
          await fs.unlink(path.join(avatarDir, existing)).catch(() => {});
        }
      }
    } catch (error) {
      console.log('Could not clean up old avatar:', error);
    }

    // Save avatar path to database
    const avatarPath = `/uploads/avatars/${filename}`;
    const user = await prisma.user.update({
      where: { id: req.user!.userId },
      data: { avatar: avatarPath },
      select: {
        id: true,
        username: true,
        email: true,
        displayName: true,
        bio: true,
        avatar: true,
        isAdmin: true,
        role: true,
        updatedAt: true,
      },
    });

    res.json(user);
  } catch (error) {
    console.error('Avatar upload error:', error);
    res.status(500).json({ error: 'Failed to upload avatar' });
  }
});

/**
 * PATCH /api/auth/profile
 * Update user profile (requires authentication)
 */
router.patch('/profile', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const updateSchema = z.object({
      displayName: z.string().max(50).optional(),
      bio: z.string().max(500).optional(),
      avatar: z.string().max(2048).refine(
        val => val === '' || /^https:\/\//i.test(val),
        { message: 'Avatar must be an https:// URL or empty (use avatar upload for local images).' }
      ).optional(),
      colorTheme: z.enum(['default', 'fizzy']).optional(),
      defaultPublicShares: z.boolean().optional(),
      emailActivityNotifications: z.boolean().optional(),
      emailActivityFrequency: z.enum(['immediate', 'batched', 'daily', 'off']).optional(),
      emailOnboarding: z.boolean().optional(),
    });

    const validatedData = updateSchema.parse(req.body);
    if (prohibitedContent(`${validatedData.displayName || ''} ${validatedData.bio || ''}`)) { res.status(422).json({ error: 'This profile conflicts with the community content rules.' }); return; }
    if (mobileSafetyConfigured && validatedData.avatar) { res.status(422).json({ error: 'Custom avatars are unavailable while image moderation is not supported.' }); return; }

    // Keep boolean emailActivityNotifications and enum emailActivityFrequency in lockstep
    const updatePayload: Record<string, unknown> = { ...validatedData };
    if (validatedData.emailActivityFrequency !== undefined) {
      updatePayload.emailActivityNotifications = validatedData.emailActivityFrequency !== 'off';
    } else if (validatedData.emailActivityNotifications !== undefined) {
      updatePayload.emailActivityFrequency = validatedData.emailActivityNotifications ? 'batched' : 'off';
    }

    const user = await prisma.user.update({
      where: { id: req.user!.userId },
      data: updatePayload,
      select: {
        id: true,
        username: true,
        email: true,
        displayName: true,
        bio: true,
        avatar: true,
        isAdmin: true,
        role: true,
        colorTheme: true,
        defaultPublicShares: true,
        emailActivityNotifications: true,
        emailActivityFrequency: true,
        emailOnboarding: true,
        onboardingStepSent: true,
        updatedAt: true,
      },
    });

    res.json(user);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update profile error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/auth/welcome-tour-seen
 * Mark welcome tour as seen for current user
 */
router.post('/welcome-tour-seen', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.user.update({
      where: { id: req.user!.userId },
      data: { hasSeenWelcomeTour: true },
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Mark welcome tour seen error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/auth/mastodon-feature-seen
 * Mark Mastodon feature announcement as seen for current user
 */
router.post('/mastodon-feature-seen', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.user.update({
      where: { id: req.user!.userId },
      data: { hasSeenMastodonFeature: true },
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Mark Mastodon feature seen error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/auth/stats
 * Get user reading stats including streak and articles this week
 */
router.get('/stats', authenticate, async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    // Calculate streak: count consecutive days with at least one read article
    // Going backwards from today
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Get all read dates for this user (grouped by day)
    const readArticles = await prisma.readArticle.findMany({
      where: { userId },
      select: { readAt: true },
      orderBy: { readAt: 'desc' },
    });

    // Group by date and get unique days
    const readDays = new Set<string>();
    readArticles.forEach(r => {
      const date = new Date(r.readAt);
      date.setHours(0, 0, 0, 0);
      readDays.add(date.toISOString().split('T')[0]);
    });

    // Calculate streak
    let streak = 0;
    const checkDate = new Date(today);

    while (true) {
      const dateStr = checkDate.toISOString().split('T')[0];
      if (readDays.has(dateStr)) {
        streak++;
        checkDate.setDate(checkDate.getDate() - 1);
      } else {
        // If it's today and no articles yet, check yesterday
        if (streak === 0) {
          checkDate.setDate(checkDate.getDate() - 1);
          const yesterdayStr = checkDate.toISOString().split('T')[0];
          if (readDays.has(yesterdayStr)) {
            // Continue counting from yesterday
            streak++;
            checkDate.setDate(checkDate.getDate() - 1);
            continue;
          }
        }
        break;
      }
    }

    // Calculate articles read this week (Monday to Sunday)
    const startOfWeek = new Date(today);
    const dayOfWeek = startOfWeek.getDay();
    const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1; // Adjust so Monday is start
    startOfWeek.setDate(startOfWeek.getDate() - diff);
    startOfWeek.setHours(0, 0, 0, 0);

    const articlesThisWeek = await prisma.readArticle.count({
      where: {
        userId,
        readAt: { gte: startOfWeek },
      },
    });

    // Total articles read
    const totalRead = await prisma.readArticle.count({
      where: { userId },
    });

    // Check if user has read today (for "read today to keep streak" message)
    const todayStr = today.toISOString().split('T')[0];
    const hasReadToday = readDays.has(todayStr);

    res.json({
      streak,
      articlesThisWeek,
      totalRead,
      hasReadToday,
    });
  } catch (error) {
    console.error('Get stats error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/auth/forgot-password
 * Request a password reset token
 */
router.post('/forgot-password', async (req: Request, res: Response): Promise<void> => {
  try {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);

    // Find user by email
    const user = await prisma.user.findUnique({
      where: { email },
    });

    // Always return success even if user doesn't exist (security best practice)
    if (!user) {
      res.json({ message: 'If an account exists with that email, a password reset link will be sent.' });
      return;
    }

    // Generate random token
    const crypto = await import('crypto');
    const token = crypto.randomBytes(32).toString('hex');

    // Create reset token (expires in 24 hours)
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        token,
        expiresAt,
      },
    });

    const resetUrl = `${env.FRONTEND_URL || env.BASE_URL}/reset-password?token=${token}`;

    if (await isEmailReady()) {
      // Sent in the background: waiting for the mail service here would make a
      // request for a real account slower than one for an unknown address, and
      // that difference tells a stranger which emails have accounts.
      sendPasswordResetEmail(user.email, user.username, token)
        .then(sent => { if (!sent) console.error(`Password reset email to ${user.email} was not accepted by the mail service`); })
        .catch(error => console.error('Password reset email error:', error));
      console.log(`Password reset requested for ${user.email}; link emailed`);
    } else {
      // No mail service: the log is the only way an admin can pass the link along.
      console.log(`Password reset token generated for ${user.email} (not emailed): ${resetUrl}`);
    }

    res.json({ message: 'If an account exists with that email, a password reset link will be sent.' });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Forgot password error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/auth/reset-password
 * Reset password using a valid token
 */
router.post('/reset-password', async (req: Request, res: Response): Promise<void> => {
  try {
    const { token, newPassword } = z.object({
      token: z.string(),
      newPassword: z.string().min(8),
    }).parse(req.body);

    // Find valid, unused token
    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { token },
      include: { user: true },
    });

    if (!resetToken || resetToken.used || resetToken.expiresAt < new Date()) {
      res.status(400).json({ error: 'Invalid or expired reset token' });
      return;
    }

    // Hash new password before atomic token claim + update
    const hashedPassword = await hashPassword(newPassword);

    // Atomically claim the token so concurrent replays cannot succeed
    const claimed = await prisma.$transaction(async tx => {
      const updated = await tx.passwordResetToken.updateMany({
        where: { id: resetToken.id, used: false, expiresAt: { gt: new Date() } },
        data: { used: true },
      });
      if (updated.count !== 1) return false;
      await tx.user.update({
        where: { id: resetToken.userId },
        data: { password: hashedPassword, tokenVersion: { increment: 1 }, sessions: { deleteMany: {} } },
      });
      return true;
    });

    if (!claimed) {
      res.status(400).json({ error: 'Invalid or expired reset token' });
      return;
    }

    // Create notification
    await prisma.notification.create({
      data: {
        userId: resetToken.userId,
        fromUserId: resetToken.userId,
        type: 'system',
        content: 'Your password has been successfully reset.',
        read: false,
      },
    });

    io.in(`user:${resetToken.userId}`).disconnectSockets();
    res.json({ message: 'Password reset successfully' });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Reset password error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
