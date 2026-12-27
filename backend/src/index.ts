import { communityPolicy, mobileSafetyConfigured } from './services/contentPolicy';
import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { env } from './config/env';
import { prisma, connectDatabase } from './config/database';
import { startFeedPoller, stopFeedPoller, getPollerStats } from './services/feedPoller';
import { startDigestScheduler, stopDigestScheduler } from './services/digestScheduler';
import { startArchiveScheduler } from './services/archiveService';
import { startFtsBackfill, stopFtsBackfill } from './services/searchService';
import { startSmallWebSync, stopSmallWebSync } from './services/smallwebService';
import { startBlogrollMiner, stopBlogrollMiner } from './services/blogrollService';
import rateLimit from 'express-rate-limit';
import { Feed } from 'feed';
import accountRoutes from './routes/account';
import moderationRoutes from './routes/moderation';
import { verifyAuthenticatedUser } from './middleware/auth';

// Import routes
import authRoutes from './routes/auth';
import feedRoutes from './routes/feeds';
import articleRoutes from './routes/articles';
import commentRoutes from './routes/comments';
import socialRoutes from './routes/social';
import notificationRoutes from './routes/notifications';
import folderRoutes from './routes/folders';
import digestRoutes from './routes/digests';
import discoverRoutes from './routes/discover';
import searchRoutes from './routes/search';
import lensesRoutes from './routes/lenses';
import inviteRoutes from './routes/invites';
import exportRoutes from './routes/export';
import adminRoutes from './routes/admin';
import subscriptionRoutes from './routes/subscriptions';
import collaborativeRoutes from './routes/collaborative';
import { getDeepLinkConfig, getPublicAnalyticsConfig, isEmailConfigured, isLlmConfigured } from './services/settingsService';
import {
  buildAndroidAssetLinks,
  buildAppleAppSiteAssociation,
  renderShareOgHtml,
} from './services/shareOgService';
import {
  startTableDigestScheduler,
  stopTableDigestScheduler,
} from './services/tableDigestEmailService';
import {
  startOnboardingDripScheduler,
  stopOnboardingDripScheduler,
} from './services/lifecycleEmailService';
import pushRoutes from './routes/push';
import { demoGuard, prepareDemoDatabase } from './services/demo';
import mastodonRoutes from './routes/mastodon';
import announcementRoutes from './routes/announcements';

const app = express();
app.disable('x-powered-by');
const httpServer = createServer(app);

// Native origins are fixed by the bundled app. Browser origins must be explicit.
const allowedOrigins = new Set([
  new URL(env.BASE_URL).origin,
  ...(env.FRONTEND_URL ? [new URL(env.FRONTEND_URL).origin] : []),
  'capacitor://localhost', 'http://localhost', 'https://localhost',
  ...(env.CORS_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean),
]);
const corsOptions = {
  origin: (origin: string | undefined, callback: (error: Error | null, allowed?: boolean) => void) => {
    callback(null, !origin || allowedOrigins.has(origin));
  },
  credentials: true,
};
const io = new Server(httpServer, { cors: corsOptions });
// Restrict forwarded-IP trust to the configured proxy topology.
app.set('trust proxy', env.TRUST_PROXY);
app.use(cors(corsOptions));

// Baseline HTTP security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
// API v1 is an additive alias; old clients continue using /api during migration.
app.use((req, _res, next) => {
  if (/^\/api\/v1(?:\/|\?|$)/.test(req.url)) req.url = req.url.replace('/api/v1', '/api');
  next();
});


app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // Limit each IP to 1000 requests per windowMs (increased for development)
  message: 'Too many requests, please try again later.',
  validate: { trustProxy: false }, // Disable trust proxy validation warning
});

app.use(['/api/', '/health', '/feed.xml', '/rss'], limiter);

// Demo mode: reads pass, every change is turned away (see services/demo.ts)
if (env.DEMO_MODE) app.use('/api', demoGuard);

// Serve uploaded files (avatars, etc.) strictly sandboxed with nosniff
const uploadsPath = path.join(__dirname, '../uploads');
app.use('/uploads', (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  next();
}, express.static(uploadsPath));

// Serve static files from frontend build
const frontendPath = path.join(__dirname, '../../frontend/dist');
app.use(express.static(frontendPath));

// API info endpoint (moved to /api)
app.get('/api', (_req, res) => {
  res.json({
    name: 'ourss API',
    version: '0.1.0',
    message: 'API server running.',
    endpoints: {
      health: '/health',
      instance: '/api/instance',
      auth: '/api/auth/*',
      feeds: '/api/feeds/*',
      articles: '/api/articles/*',
      search: '/api/search/*',
      lenses: '/api/lenses/*',
      digests: '/api/digests/*',
    },
  });
});

// Health check. Returns 503 + status 'degraded' when the poller or digests look stale,
// so a plain HTTP probe goes red without parsing the body.
const APP_VERSION = process.env.APP_VERSION || '1.4.0';
const apiMetadata = {
  apiVersion: '1', apiVersions: ['1'], apiBase: '/api/v1',
  capabilities: ['community', 'public-rss', 'sessions', 'account-export', 'account-deletion', 'article-state', 'moderation'],
};

app.get('/readyz', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ready' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
});
const STALE_POLL_MS = 45 * 60 * 1000;
const STALE_DIGEST_MS = 8 * 24 * 60 * 60 * 1000;

function resolveSqlitePath(): string | null {
  const url = env.DATABASE_URL;
  if (!url.startsWith('file:')) return null;
  const raw = url.slice('file:'.length).split('?')[0];
  if (path.isAbsolute(raw)) return raw;
  // Prisma resolves relative SQLite paths against the schema file (backend/prisma/);
  // older setups put the file relative to backend/. Try both.
  const backendDir = path.resolve(__dirname, '..');
  const candidates = [path.join(backendDir, 'prisma', raw), path.join(backendDir, raw)];
  return candidates.find(c => fs.existsSync(c)) || candidates[0];
}

function dbSizeMb(): number | null {
  const file = resolveSqlitePath();
  if (!file) return null;
  try {
    let bytes = fs.statSync(file).size;
    const wal = `${file}-wal`;
    if (fs.existsSync(wal)) bytes += fs.statSync(wal).size;
    return Math.round((bytes / (1024 * 1024)) * 10) / 10;
  } catch {
    return null;
  }
}

app.get('/health', async (req, res) => {
  const now = Date.now();
  const poller = getPollerStats();
  const digestsEnabled = env.DIGEST_ENABLED;
  const openaiConfigured = await isLlmConfigured().catch(() => false);

  let lastDigestAt: Date | null = null;
  try {
    const latest = await prisma.digest.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    lastDigestAt = latest?.createdAt ?? null;
  } catch (error) {
    console.error('Health: digest lookup failed:', error);
  }

  const problems: string[] = [];
  if (poller.lastPollFinishedAt && now - poller.lastPollFinishedAt.getTime() > STALE_POLL_MS) {
    problems.push('poll stale');
  }
  if (digestsEnabled && lastDigestAt && now - lastDigestAt.getTime() > STALE_DIGEST_MS) {
    problems.push('digest stale');
  }
  if (digestsEnabled && !openaiConfigured) {
    problems.push('OpenAI key missing');
  }

  const status = problems.length === 0 ? 'ok' : 'degraded';

  // Only expose detailed operational metadata to authenticated admins
  let isAdminCaller = false;
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const caller = await verifyAuthenticatedUser(authHeader.slice(7)).catch(() => null);
    isAdminCaller = Boolean(caller?.isAdmin);
  }

  if (!isAdminCaller) {
    res.status(status === 'ok' ? 200 : 503).json({ status });
    return;
  }

  res.status(status === 'ok' ? 200 : 503).json({
    status,
    problems,
    version: APP_VERSION,
    uptimeSec: Math.round(process.uptime()),
    lastPollStartedAt: poller.lastPollStartedAt,
    lastPollFinishedAt: poller.lastPollFinishedAt,
    lastPollStats: poller.lastPollStats,
    lastDigestAt,
    digestsEnabled,
    dbSizeMb: dbSizeMb(),
    openaiConfigured,
  });
});

// Instance info endpoint (public, no auth required - must be before subscriptionRoutes)
app.get('/api/instance', async (_req, res) => {
  try {
    const [instance, userCount, emailConfigured, deepLinks, analytics] = await Promise.all([
      prisma.instance.findFirst(),
      prisma.user.count(),
      isEmailConfigured().catch(() => false),
      getDeepLinkConfig().catch(() => null),
      getPublicAnalyticsConfig().catch(() => null),
    ]);

    res.json({
      name: instance?.name || env.INSTANCE_NAME,
      description: instance?.description || env.INSTANCE_DESCRIPTION,
      allowRegistration: instance?.allowRegistration ?? env.ALLOW_REGISTRATION,
      version: APP_VERSION,
      ...apiMetadata,
      policy: communityPolicy,
      mobileSafetyConfigured,
      emailConfigured,
      analytics,
      testflightUrl: deepLinks?.iosTestflightUrl || null,
      features: { digests: env.FEATURES.has('digests'), collab: env.FEATURES.has('collab') },
      registrationMode: (instance?.allowRegistration ?? env.ALLOW_REGISTRATION) ? 'invite' : 'closed',
      userCount,
      demo: env.DEMO_MODE,
    });
  } catch (error) {
    console.error('Instance info error:', error);
    res.json({
      name: env.INSTANCE_NAME,
      description: env.INSTANCE_DESCRIPTION,
      allowRegistration: env.ALLOW_REGISTRATION,
      version: APP_VERSION,
      ...apiMetadata,
      policy: communityPolicy,
      mobileSafetyConfigured,
      emailConfigured: false,
      testflightUrl: null,
      features: { digests: env.FEATURES.has('digests'), collab: env.FEATURES.has('collab') },
    });
  }
});

// Optional native Universal Links / Android App Links association files.
// Only served when an admin configures Apple Team ID / Android package in Integrations or env.
app.get('/.well-known/apple-app-site-association', async (_req, res) => {
  try {
    const doc = await buildAppleAppSiteAssociation();
    if (!doc) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(JSON.stringify(doc));
  } catch (error) {
    console.error('AASA render error:', error);
    res.status(500).end();
  }
});

app.get('/.well-known/assetlinks.json', async (_req, res) => {
  try {
    const doc = await buildAndroidAssetLinks();
    if (!doc) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(JSON.stringify(doc));
  } catch (error) {
    console.error('assetlinks render error:', error);
    res.status(500).end();
  }
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/moderation', moderationRoutes);
app.use('/api/feeds', feedRoutes);
app.use('/api/articles', articleRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/social', socialRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/folders', folderRoutes);
app.use('/api/digests', digestRoutes);
app.use('/api/discover', discoverRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/lenses', lensesRoutes);
app.use('/api/invites', inviteRoutes);
app.use('/api/export', exportRoutes);
app.use('/api/admin', adminRoutes);

// Optional features, mounted only when named in FEATURES (default: off → 404).
// Disabled prefixes get an explicit 404 so they don't fall through to the
// catch-all subscription router (401) or the SPA index.html.
const features = env.FEATURES;
const featureDisabled = (_req: express.Request, res: express.Response) => {
  res.status(404).json({ error: 'Feature not enabled on this instance' });
};
const optionalRoutes: Array<[flag: string, prefix: string, router: express.Router]> = [
  ['collab', '/api/collaborative', collaborativeRoutes],
  ['push', '/api/push', pushRoutes],
  ['mastodon', '/api/mastodon', mastodonRoutes],
  ['announcements', '/api/announcements', announcementRoutes],
];
for (const [flag, prefix, router] of optionalRoutes) {
  app.use(prefix, features.has(flag) ? router : featureDisabled);
}
// subscriptionRoutes must be LAST since it mounts at '/api' and would catch all /api/* routes
app.use('/api', subscriptionRoutes);

// Public RSS feed endpoint for public shares
app.get('/feed.xml', async (_req, res) => {
  try {
    const instance = await prisma.instance.findFirst();
    const instanceName = instance?.name || env.INSTANCE_NAME;
    const instanceDescription = instance?.description || env.INSTANCE_DESCRIPTION;

    // Create RSS feed
    const feed = new Feed({
      title: `${instanceName} - Public Shares`,
      description: instanceDescription || `Public article shares from ${instanceName}`,
      id: env.BASE_URL,
      link: env.BASE_URL,
      language: 'en',
      favicon: `${env.BASE_URL}/favicon.ico`,
      copyright: `All rights reserved ${new Date().getFullYear()}, ${instanceName}`,
      generator: 'ourss',
      feedLinks: {
        rss: `${env.BASE_URL}/feed.xml`,
      },
    });

    // Get all public shares
    const publicShares = await prisma.share.findMany({
      where: { isPublic: true, user: { suspended: false } },
      include: {
        user: {
          select: {
            username: true,
            displayName: true,
          },
        },
        article: {
          include: {
            feed: {
              select: {
                title: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100, // Limit to 100 most recent public shares
    });

    // Add items to feed
    publicShares.forEach((share) => {
      const userName = share.user.displayName || share.user.username;
      const articleTitle = share.article.title;
      const feedTitle = share.article.feed.title;

      let description = '';
      if (share.note) {
        description += `<p><em>"${share.note}"</em> - @${share.user.username}</p>`;
      }
      if (share.article.excerpt) {
        description += `<p>${share.article.excerpt}</p>`;
      }
      description += `<p>From: ${feedTitle}</p>`;

      feed.addItem({
        title: `${articleTitle} - shared by @${share.user.username}`,
        id: share.id,
        link: share.article.url,
        description: description,
        content: description,
        author: [
          {
            name: userName,
          },
        ],
        date: new Date(share.createdAt),
        published: new Date(share.createdAt),
      });
    });

    // Set proper content type and send RSS
    res.type('application/rss+xml; charset=utf-8');
    res.send(feed.rss2());
  } catch (error) {
    console.error('RSS feed generation error:', error);
    res.status(500).send('Error generating RSS feed');
  }
});

// Alternative path for RSS feed
app.get('/rss', async (req, res) => {
  // Redirect to /feed.xml
  return app._router.handle(
    { ...req, url: '/feed.xml', path: '/feed.xml' },
    res,
    () => {}
  );
});

// Community comments must not be streamed to unauthenticated visitors.
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string') throw new Error('Missing token');
    socket.data.user = await verifyAuthenticatedUser(token);
    next();
  } catch { next(new Error('Authentication required')); }
});

// Socket.io connection handling
io.on('connection', (socket) => {
  const expiresAt = Math.min((socket.data.user.exp || 0) * 1000, socket.data.user.sessionExpiresAt || Infinity);
  const expiryTimer = setTimeout(() => socket.disconnect(true), Math.max(0, expiresAt - Date.now()));
  socket.once('disconnect', () => clearTimeout(expiryTimer));
  socket.join(`user:${socket.data.user.userId}`);
  if (socket.data.user.sessionId) socket.join(`session:${socket.data.user.sessionId}`);
  // Join article room for real-time comments
  socket.on('join-article', (articleId: string) => {
    if (typeof articleId === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(articleId)) socket.join(`article:${articleId}`);
  });

  socket.on('leave-article', (articleId: string) => {
    socket.leave(`article:${articleId}`);
  });
});

// Export io for use in other modules
export { io };

let cachedIndexHtml: string | null = null;
function loadFrontendIndexHtml(): string | null {
  if (cachedIndexHtml !== null) return cachedIndexHtml;
  try {
    cachedIndexHtml = fs.readFileSync(path.join(frontendPath, 'index.html'), 'utf8');
    return cachedIndexHtml;
  } catch {
    return null;
  }
}

// Individual share permalink: inject Open Graph + optional Smart App Banner tags server-side.
app.get('/s/:id', async (req, res) => {
  const indexHtml = loadFrontendIndexHtml();
  if (!indexHtml) {
    res.sendFile(path.join(frontendPath, 'index.html'));
    return;
  }

  try {
    const fallbackBase = `${req.protocol}://${req.get('host')}`;
    const { html, cacheNoStore } = await renderShareOgHtml(indexHtml, req.params.id, fallbackBase);
    if (cacheNoStore) {
      res.setHeader('Cache-Control', 'no-store');
    }
    res.type('html').send(html);
  } catch (error) {
    console.error('Share OG render error:', error);
    res.sendFile(path.join(frontendPath, 'index.html'));
  }
});

// Catch-all handler: send back React's index.html file for client-side routing
app.get('*', (_req, res) => {
  res.sendFile(path.join(frontendPath, 'index.html'));
});

// Error handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Error:', err);
  res.status(err.status || 500).json({
    error: env.NODE_ENV === 'development' ? err.message : 'Internal server error',
  });
});

// Start server
async function start() {
  try {
    // Connect and set SQLite pragmas (WAL, busy_timeout)
    await connectDatabase();
    console.log('✓ Database connected');

    if (env.DIGEST_ENABLED && !(await isLlmConfigured())) {
      console.warn('⚠ DIGEST_ENABLED is true but no OpenAI key is set. Weekly digests will fail until an admin adds one under Integrations or OPENAI_API_KEY is set.');
    }
    console.log(`Features: ${Array.from(env.FEATURES).join(', ') || '(none)'}`);

    // Initialize instance if not exists
    const instanceCount = await prisma.instance.count();
    if (instanceCount === 0) {
      await prisma.instance.create({
        data: {
          name: env.INSTANCE_NAME,
          description: env.INSTANCE_DESCRIPTION,
          allowRegistration: env.ALLOW_REGISTRATION,
          maxUsers: env.MAX_USERS,
        },
      });
      console.log('✓ Instance initialized');
    }

    if (env.DEMO_MODE) {
      // The demo's feeds are invented, so nothing is polled, digested or archived.
      await prepareDemoDatabase();
    } else {
      // Start feed poller
      startFeedPoller();

      // Start digest scheduler
      startDigestScheduler();

      // Start archive scheduler (Inkwell-style fade after 7 days)
      startArchiveScheduler();

      // Start optional email schedulers (no-op unless Resend + admin toggle enabled)
      await startTableDigestScheduler();
      startOnboardingDripScheduler();
    }

    // Start HTTP server
    const port = parseInt(env.PORT, 10);
    httpServer.listen(port, () => {
      console.log('');
      console.log('=================================');
      console.log(`🚀 ourss Server Running`);
      console.log('=================================');
      console.log(`Environment: ${env.NODE_ENV}`);
      console.log(`Port: ${port}`);
      console.log(`URL: ${env.BASE_URL}`);
      console.log('=================================');
      console.log('');
      startFtsBackfill();
      startSmallWebSync();
      startBlogrollMiner();
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Graceful shutdown: stop background jobs, drain HTTP & WebSockets, then disconnect DB
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down gracefully...`);
  stopFeedPoller();
  stopDigestScheduler();
  stopTableDigestScheduler();
  stopOnboardingDripScheduler();
  stopFtsBackfill();
  stopSmallWebSync();
  stopBlogrollMiner();

  const forceTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 15_000);
  forceTimer.unref();

  try {
    await new Promise<void>(resolve => {
      io.close(() => resolve());
    });
    await new Promise<void>(resolve => {
      httpServer.close(() => {
        console.log('HTTP server closed');
        resolve();
      });
    });
    await prisma.$disconnect();
  } catch (error) {
    console.error('Error during shutdown:', error);
  } finally {
    clearTimeout(forceTimer);
    process.exit(0);
  }
}

process.on('SIGTERM', () => { shutdown('SIGTERM'); });
process.on('SIGINT', () => { shutdown('SIGINT'); });

start();
