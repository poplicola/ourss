import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { isClipFeedUrl, NOT_CLIP_FEED } from '../utils/clipFeed';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { starterPacks } from '../data/starterPacks';
import { fetchFeed } from '../services/feedFetcher';
import { excludedUsers } from '../services/moderationService';
import {
  extractCommunityFootnotes,
  getFeedCadenceMap,
  previewFeed,
  resolveDiscovery,
} from '../services/discoveryService';
import { getDirectoryTopics, indieDirectory, searchIndieDirectory } from '../data/indieDirectory';
import {
  getNeighborhoodForUser,
} from '../services/blogrollService';
import { getSmallWebDomainCount } from '../services/smallwebService';
import {
  ExternalArticleError,
  readExternalArticle,
  searchOpenWeb,
} from '../services/humanWebService';
import { getOnboardingContext } from '../services/onboardingStarterService';

const router = Router();

function withScheme(input: string): string {
  const trimmed = input.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

const previewUrlInput = z.string().trim().min(1).max(2048).transform(withScheme).pipe(z.string().url());

function normalizeUrlKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(withScheme(raw));
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${host}${pathname}${parsed.search}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase().replace(/\/+$/, '');
  }
}

function normalizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(withScheme(raw)).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

// All routes require authentication
router.use(authenticate);

/**
 * GET /api/discover/onboarding-context
 * Host-curated starter feeds + live recent Friends shares for WelcomeTour.
 */
router.get('/onboarding-context', async (req: Request, res: Response): Promise<void> => {
  try {
    const context = await getOnboardingContext(req.user!.userId);
    res.json(context);
  } catch (error) {
    console.error('Onboarding context error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/discover/popular
 * Get the most popular feeds on this instance
 */
router.get('/popular', async (req: Request, res: Response): Promise<void> => {
  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const userId = req.user!.userId;
    const excluded = await excludedUsers(userId);

    const [popularFeeds, userSubs] = await Promise.all([
      prisma.feed.findMany({
        where: NOT_CLIP_FEED,
        include: {
          _count: {
            select: {
              subscriptions: true,
            },
          },
          subscriptions: {
            where: { userId: { notIn: excluded } },
            include: {
              user: {
                select: {
                  id: true,
                  username: true,
                  displayName: true,
                  avatar: true,
                },
              },
            },
            take: 10,
          },
        },
        orderBy: {
          subscriptions: {
            _count: 'desc',
          },
        },
        take: limit,
      }),
      prisma.subscription.findMany({
        where: { userId },
        select: { id: true, feedId: true, cadence: true },
      }),
    ]);

    const subMap = new Map(userSubs.map(s => [s.feedId, s]));
    const activePopular = popularFeeds.filter(feed => feed._count.subscriptions > 0);
    const cadenceMap = await getFeedCadenceMap(activePopular.map(f => f.id));

    const feedsWithCounts = activePopular.map(feed => {
      const sub = subMap.get(feed.id);
      const cad = cadenceMap.get(feed.id);
      return {
        id: feed.id,
        url: feed.url,
        title: feed.title,
        description: feed.description,
        siteUrl: feed.siteUrl,
        imageUrl: feed.imageUrl,
        subscriberCount: feed._count.subscriptions,
        isSubscribed: Boolean(sub),
        subscriptionId: sub?.id ?? null,
        cadence: sub?.cadence ?? null,
        cadenceLabel: cad?.cadenceLabel ?? 'new feed',
        lastPostAt: cad?.lastPostAt ? cad.lastPostAt.toISOString() : null,
        subscribers: feed.subscriptions.map(s => s.user),
      };
    });

    res.json({ feeds: feedsWithCounts });
  } catch (error) {
    console.error('Get popular feeds error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/discover/resolve?q=...
 * 3-tier unified discovery resolver (platform adapters, site sniffer, community, footnotes, indie directory)
 */
router.get('/resolve', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      q: z.string().max(600).default(''),
    });
    const { q } = schema.parse(req.query);
    const resolution = await resolveDiscovery(q, req.user!.userId);
    res.json(resolution);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Discover resolve error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/discover/preview
 * Preview a feed (local or remote via safeFetch) before subscribing
 */
router.post('/preview', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      url: previewUrlInput,
    });
    const { url } = schema.parse(req.body);
    if (isClipFeedUrl(url)) {
      res.status(422).json({ error: 'This is a one-off shared link — no RSS feed was found for this site.' });
      return;
    }
    const preview = await previewFeed(url, req.user!.userId);
    res.json(preview);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    const message = error instanceof Error ? error.message : 'Unable to preview feed';
    const isClientError =
      /not permitted|only public|invalid outbound|port 80|failed to fetch/i.test(message);
    res.status(isClientError ? 422 : 500).json({ error: message });
  }
});

/**
 * GET /api/discover/open-web?q=...&source=all|marginalia|arena|hn|scholar|smallweb|neighborhood&limit=20
 * Zero-AI Human Web search across open indie indexes, Kagi Small Web, and 2-hop blogroll neighborhood
 */
router.get('/open-web', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      q: z.string().trim().max(300).default(''),
      source: z
        .enum(['all', 'marginalia', 'arena', 'hn', 'scholar', 'smallweb', 'neighborhood'])
        .default('all'),
      limit: z.coerce.number().int().min(1).max(50).default(20),
    });

    const { q, source, limit } = schema.parse(req.query);
    if (!q && source !== 'smallweb' && source !== 'neighborhood') {
      res.status(400).json({ error: 'Query parameter q is required' });
      return;
    }

    const result = await searchOpenWeb(req.user!.userId, { query: q, source, limit });
    res.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Open-web search error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/discover/neighborhood?q=...&limit=30
 * 2-hop trust neighborhood: sites vouched for by feeds the user (or community) follows
 */
router.get('/neighborhood', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      q: z.string().trim().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    });

    const { q, limit } = schema.parse(req.query);
    const [result, smallWebDomainCount] = await Promise.all([
      getNeighborhoodForUser(req.user!.userId, q, limit),
      getSmallWebDomainCount(),
    ]);

    res.json({
      sites: result.sites,
      total: result.sites.length,
      totalCitations: result.totalCitations,
      edgeCount: result.edgeCount,
      edgesTotal: result.edgesTotal,
      totalEdges: result.edgeCount,
      crawledFeedCount: result.crawledFeedCount,
      lastMinedAt: result.lastMinedAt,
      blogrollEdgeCount: result.edgesTotal,
      smallWebDomainCount,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get neighborhood error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/discover/read-article
 * Clean, SSRF-safe outside-article reader with deterministic page-craft telemetry & provenance badges
 */
router.post('/read-article', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      url: previewUrlInput,
      fallbackTitle: z.string().trim().max(400).optional(),
      fallbackExcerpt: z.string().trim().max(2000).optional(),
    });
    const { url, fallbackTitle, fallbackExcerpt } = schema.parse(req.body);
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      res.status(422).json({ error: 'Only public HTTP(S) URLs are supported' });
      return;
    }

    const article = await readExternalArticle(req.user!.userId, url, {
      fallbackTitle,
      fallbackExcerpt,
    });
    res.json(article);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    if (error instanceof ExternalArticleError) {
      res.status(error.statusCode).json({
        error: error.message,
        code: error.code,
        ...(error.upstreamStatus ? { upstreamStatus: error.upstreamStatus } : {}),
      });
      return;
    }
    const message = error instanceof Error ? error.message : 'Unable to read external article';
    const isClientError =
      /not permitted|only public|invalid outbound|port 80|failed to fetch|unsupported content|exceeds size|timed out|too many redirects|redirect missing|https downgrade|enotfound|econnrefused|getaddrinfo/i.test(
        message
      );
    res.status(isClientError ? 422 : 500).json({
      error: message,
      code: isClientError ? 'READER_FETCH_REJECTED' : 'READER_INTERNAL_ERROR',
    });
  }
});

/**
 * GET /api/discover/footnotes
 * Ranked sources cited across community comments and article links
 */
router.get('/footnotes', async (req: Request, res: Response): Promise<void> => {
  try {
    const sources = await extractCommunityFootnotes(req.user!.userId);
    res.json({ sources });
  } catch (error) {
    console.error('Get footnotes error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/discover/directory?q=...&topic=...&limit=...
 * Search or browse the curated offline open indie feed directory
 */
router.get('/directory', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      q: z.string().max(200).default(''),
      topic: z.string().max(60).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
      offset: z.coerce.number().int().min(0).default(0),
    });
    const { q, topic, limit, offset } = schema.parse(req.query);

    const userSubs = await prisma.subscription.findMany({
      where: { userId: req.user!.userId },
      include: { feed: { select: { url: true, siteUrl: true } } },
    });

    const subByUrl = new Map<string, { id: string; cadence: string }>();
    const subByHost = new Map<string, { id: string; cadence: string }>();
    for (const s of userSubs) {
      const k = normalizeUrlKey(s.feed.url);
      if (k) subByUrl.set(k, { id: s.id, cadence: s.cadence });
      const h = normalizeHost(s.feed.siteUrl);
      if (h && !h.endsWith('.invalid')) subByHost.set(h, { id: s.id, cadence: s.cadence });
    }

    const titleKey = (title: string) => title.normalize('NFKC').trim().toLowerCase();
    const matches = searchIndieDirectory(q, topic, indieDirectory.length).sort((a, b) =>
      titleKey(a.title).localeCompare(titleKey(b.title), 'en') || a.url.localeCompare(b.url, 'en')
    );
    const feeds = matches.slice(offset, offset + limit).map(entry => {
      const matchedSub =
        subByUrl.get(normalizeUrlKey(entry.url) || '') ||
        subByHost.get(normalizeHost(entry.siteUrl) || '');
      return {
        ...entry,
        feedUrl: entry.url,
        isSubscribed: Boolean(matchedSub),
        subscriptionId: matchedSub?.id ?? null,
        currentCadence: matchedSub?.cadence ?? null,
      };
    });

    res.json({
      feeds,
      topics: getDirectoryTopics(),
      total: matches.length,
      limit,
      offset,
      hasMore: offset + feeds.length < matches.length,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Get directory error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/discover/readby/:username
 * List the feeds subscribed to by a community member
 */
router.get('/readby/:username', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const excluded = await excludedUsers(userId);
    const rawUsername = req.params.username.replace(/^@/, '').trim();

    const member = await prisma.user.findFirst({
      where: {
        username: rawUsername,
        suspended: false,
        id: { notIn: excluded },
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatar: true,
        bio: true,
      },
    });

    if (!member) {
      res.status(404).json({ error: 'Member not found' });
      return;
    }

    const [memberSubs, mySubs] = await Promise.all([
      prisma.subscription.findMany({
        where: { userId: member.id },
        include: {
          feed: {
            include: {
              _count: { select: { subscriptions: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.subscription.findMany({
        where: { userId },
        select: { id: true, feedId: true, cadence: true },
      }),
    ]);

    const mySubMap = new Map(mySubs.map(s => [s.feedId, s]));
    const cadenceMap = await getFeedCadenceMap(memberSubs.map(s => s.feed.id));

    const feeds = memberSubs.map(s => {
      const mine = mySubMap.get(s.feed.id);
      const cad = cadenceMap.get(s.feed.id);
      return {
        id: s.feed.id,
        url: s.feed.url,
        title: s.feed.title,
        description: s.feed.description,
        siteUrl: s.feed.siteUrl,
        imageUrl: s.feed.imageUrl,
        subscriberCount: s.feed._count.subscriptions,
        isSubscribed: Boolean(mine),
        subscriptionId: mine?.id ?? null,
        cadence: mine?.cadence ?? null,
        cadenceLabel: cad?.cadenceLabel ?? 'new feed',
        lastPostAt: cad?.lastPostAt ? cad.lastPostAt.toISOString() : null,
      };
    });

    res.json({ user: member, feeds });
  } catch (error) {
    console.error('Get readby feeds error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/discover/starter-packs
 * Get curated starter packs
 */
router.get('/starter-packs', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ starterPacks });
  } catch (error) {
    console.error('Get starter packs error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/discover/bulk-subscribe
 * Subscribe to multiple feeds at once
 */
router.post('/bulk-subscribe', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      feedUrls: z.array(z.string().url()),
      folderId: z.string().uuid().optional(),
      cadence: z.enum(['today', 'lens', 'digest']).optional(),
    });

    const { feedUrls, folderId, cadence } = schema.parse(req.body);

    if (feedUrls.length === 0) {
      res.status(400).json({ error: 'No feed URLs provided' });
      return;
    }

    if (feedUrls.length > 50) {
      res.status(400).json({ error: 'Cannot subscribe to more than 50 feeds at once' });
      return;
    }

    if (folderId) {
      const ownedFolder = await prisma.folder.findFirst({
        where: { id: folderId, userId: req.user!.userId },
        select: { id: true },
      });
      if (!ownedFolder) {
        res.status(404).json({ error: 'Folder not found' });
        return;
      }
    }

    let successCount = 0;
    let skipCount = 0;
    let errorCount = 0;
    const errors: Array<{ url: string; error: string }> = [];

    for (const url of feedUrls) {
      try {
        // Check if feed exists
        let feed = await prisma.feed.findUnique({ where: { url } });

        // If feed doesn't exist, fetch and create it
        if (!feed) {
          try {
            const feedData = await fetchFeed(url);
            feed = await prisma.feed.create({
              data: {
                url,
                title: feedData.title,
                description: feedData.description,
                siteUrl: feedData.siteUrl,
                imageUrl: feedData.imageUrl,
                lastFetchedAt: new Date(),
                lastSuccessAt: new Date(),
              },
            });

            // Create articles from feed
            if (feedData.articles.length > 0) {
              for (const article of feedData.articles) {
                try {
                  await prisma.article.create({
                    data: {
                      feedId: feed.id,
                      guid: article.guid,
                      title: article.title,
                      content: article.content,
                      excerpt: article.excerpt,
                      author: article.author,
                      url: article.url,
                      imageUrl: article.imageUrl,
                      publishedAt: article.publishedAt,
                    },
                  });
                } catch (error) {
                  // Ignore duplicate errors
                  if (!(error instanceof Error && error.message.includes('Unique constraint'))) {
                    console.error(`Error creating article ${article.title}:`, error);
                  }
                }
              }
            }
          } catch (error) {
            console.error(`Failed to fetch feed ${url}:`, error);
            errorCount++;
            errors.push({
              url,
              error: error instanceof Error ? error.message : 'Failed to fetch feed',
            });
            continue;
          }
        }

        // Check if already subscribed
        const existing = await prisma.subscription.findUnique({
          where: {
            userId_feedId: {
              userId: req.user!.userId,
              feedId: feed.id,
            },
          },
        });

        if (existing) {
          skipCount++;
          continue;
        }

        // Create subscription
        await prisma.subscription.create({
          data: {
            userId: req.user!.userId,
            feedId: feed.id,
            folderId,
            ...(cadence ? { cadence } : {}),
          },
        });

        successCount++;
      } catch (error) {
        console.error(`Error subscribing to feed ${url}:`, error);
        errorCount++;
        errors.push({
          url,
          error: error instanceof Error ? error.message : 'Failed to subscribe',
        });
      }
    }

    res.json({
      success: true,
      summary: {
        total: feedUrls.length,
        subscribed: successCount,
        skipped: skipCount,
        errors: errorCount,
      },
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Bulk subscribe error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
