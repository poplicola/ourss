import { Prisma } from '@prisma/client';
import { safeFetch } from '../utils/safeFetch';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { fetchFeed } from '../services/feedFetcher';
import multer from 'multer';
import { XMLParser } from 'fast-xml-parser';
import Opml from 'opml-generator';

// People type "example.com", not "https://example.com". Add the scheme for them.
function withScheme(input: string): string {
  const trimmed = input.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}
const feedUrlInput = z
  .string()
  .trim()
  .min(1)
  .transform(withScheme)
  .pipe(z.string().url())
  .refine(url => /^https?:\/\//i.test(url), { message: 'Only HTTP(S) feed URLs are supported' });

const router = Router();

/**
 * Get a deterministic color index (1-8) for a feed based on its URL
 * Same feed URL always produces same color across all users
 */
function getFeedColorIndex(feedUrl: string): number {
  let hash = 0;
  for (let i = 0; i < feedUrl.length; i++) {
    hash = ((hash << 5) - hash) + feedUrl.charCodeAt(i);
    hash = hash & hash; // Convert to 32-bit integer
  }
  return (Math.abs(hash) % 8) + 1; // 1-8
}

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
});

// All routes require authentication
router.use(authenticate);

/**
 * GET /api/feeds
 * Get all feeds the user is subscribed to
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const subscriptions = await prisma.subscription.findMany({
      where: { userId: req.user!.userId },
      include: {
        feed: true,
        folder: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    // Calculate unread counts in a single grouped SQL query (avoids N+1 per subscription)
    const feedIds = subscriptions.map(sub => sub.feed.id);
    const unreadMap = new Map<string, number>();
    if (feedIds.length > 0) {
      const rows = await prisma.$queryRaw<Array<{ feedId: string; unreadCount: bigint | number }>>`
        SELECT a.feedId AS feedId, COUNT(*) AS unreadCount
        FROM articles a
        LEFT JOIN read_articles r ON r.articleId = a.id AND r.userId = ${req.user!.userId}
        WHERE a.feedId IN (${Prisma.join(feedIds)})
          AND a.archivedAt IS NULL
          AND r.id IS NULL
        GROUP BY a.feedId
      `;
      for (const row of rows) {
        unreadMap.set(row.feedId, Number(row.unreadCount));
      }
    }

    const subscriptionsWithExtras = subscriptions.map(sub => ({
      ...sub,
      unreadCount: unreadMap.get(sub.feed.id) ?? 0,
      colorIndex: getFeedColorIndex(sub.feed.url),
    }));

    res.json(subscriptionsWithExtras);
  } catch (error) {
    console.error('Get feeds error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/feeds/subscribe
 * Subscribe to a new feed
 */
router.post('/subscribe', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      url: feedUrlInput,
      folderId: z.string().uuid().optional(),
      customTitle: z.string().optional(),
      cadence: z.enum(['today', 'lens', 'digest']).optional(),
    });

    const { url, folderId, customTitle, cadence } = schema.parse(req.body);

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

    // Check if user is already subscribed
    let feed = await prisma.feed.findUnique({ where: { url } });

    // If feed doesn't exist, fetch and create it
    if (!feed) {
      const feedData = await fetchFeed(url);
      try {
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
      } catch (err: any) {
        if (err?.code === 'P2002') {
          feed = await prisma.feed.findUnique({ where: { url } });
        } else {
          throw err;
        }
      }
      if (!feed) {
        res.status(500).json({ error: 'Failed to create feed' });
        return;
      }

      // Create articles from feed (using individual creates to handle duplicates on SQLite)
      if (feedData.articles.length > 0) {
        for (const article of feedData.articles) {
          try {
            await prisma.article.create({
              data: {
                feedId: feed!.id,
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
            // Ignore duplicate errors (unique constraint on feedId + guid)
            if (!(error instanceof Error && error.message.includes('Unique constraint'))) {
              console.error(`Error creating article ${article.title}:`, error);
            }
          }
        }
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
      res.status(409).json({ error: 'Already subscribed to this feed' });
      return;
    }

    // Create subscription
    const subscription = await prisma.subscription.create({
      data: {
        userId: req.user!.userId,
        feedId: feed.id,
        title: customTitle,
        folderId,
        ...(cadence ? { cadence } : {}),
      },
      include: {
        feed: true,
        folder: true,
      },
    });

    res.status(201).json(subscription);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Subscribe error:', error);
    const errorMessage = error instanceof Error ? error.message : 'Failed to subscribe to feed';
    res.status(500).json({ error: errorMessage });
  }
});

/**
 * DELETE /api/feeds/:subscriptionId
 * Unsubscribe from a feed
 */
router.delete('/:subscriptionId', async (req: Request, res: Response): Promise<void> => {
  try {
    const subscription = await prisma.subscription.findUnique({
      where: { id: req.params.subscriptionId },
    });

    if (!subscription) {
      res.status(404).json({ error: 'Subscription not found' });
      return;
    }

    if (subscription.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    await prisma.subscription.delete({
      where: { id: req.params.subscriptionId },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Unsubscribe error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/feeds/:subscriptionId
 * Update subscription settings
 */
router.patch('/:subscriptionId', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      title: z.string().optional(),
      folderId: z.string().uuid().nullable().optional(),
      cadence: z.enum(['today', 'lens', 'digest']).optional(),
    });

    const validatedData = schema.parse(req.body);

    const subscription = await prisma.subscription.findUnique({
      where: { id: req.params.subscriptionId },
    });

    if (!subscription) {
      res.status(404).json({ error: 'Subscription not found' });
      return;
    }

    if (subscription.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    if (validatedData.folderId) {
      const ownedFolder = await prisma.folder.findFirst({
        where: { id: validatedData.folderId, userId: req.user!.userId },
        select: { id: true },
      });
      if (!ownedFolder) {
        res.status(404).json({ error: 'Folder not found' });
        return;
      }
    }

    const updated = await prisma.subscription.update({
      where: { id: req.params.subscriptionId },
      data: validatedData,
      include: {
        feed: true,
        folder: true,
      },
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update subscription error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/feeds/:feedId/refresh
 * Manually refresh a feed
 */
router.post('/:feedId/refresh', async (req: Request, res: Response): Promise<void> => {
  try {
    const feed = await prisma.feed.findUnique({
      where: { id: req.params.feedId },
    });

    if (!feed) {
      res.status(404).json({ error: 'Feed not found' });
      return;
    }

    // Verify user is subscribed
    const subscription = await prisma.subscription.findUnique({
      where: {
        userId_feedId: {
          userId: req.user!.userId,
          feedId: feed.id,
        },
      },
    });

    if (!subscription) {
      res.status(403).json({ error: 'Not subscribed to this feed' });
      return;
    }

    const feedData = await fetchFeed(feed.url);

    // Update feed metadata and clear any backoff state
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        title: feedData.title,
        description: feedData.description,
        siteUrl: feedData.siteUrl,
        imageUrl: feedData.imageUrl,
        lastFetchedAt: new Date(),
        lastSuccessAt: new Date(),
        fetchError: null,
        failCount: 0,
        nextFetchAt: null,
      },
    });

    // Add new articles (using individual creates to handle duplicates on SQLite)
    let addedCount = 0;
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
          addedCount++;
        } catch (error) {
          // Ignore duplicate errors (unique constraint on feedId + guid)
          if (!(error instanceof Error && error.message.includes('Unique constraint'))) {
            console.error(`Error creating article ${article.title}:`, error);
          }
        }
      }
    }

    res.json({ success: true, articlesAdded: addedCount });
  } catch (error) {
    console.error('Refresh feed error:', error);

    // Update feed with error
    await prisma.feed.update({
      where: { id: req.params.feedId },
      data: {
        fetchError: error instanceof Error ? error.message : 'Unknown error',
        lastFetchedAt: new Date(),
      },
    });

    res.status(500).json({ error: 'Failed to refresh feed' });
  }
});

/**
 * POST /api/feeds/import-opml
 * Import feeds from an OPML file
 */
router.post('/import-opml', upload.single('file'), async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }

    // Parse OPML file
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
    });

    const opmlContent = req.file.buffer.toString('utf-8');
    const parsed = parser.parse(opmlContent);

    if (!parsed.opml || !parsed.opml.body) {
      res.status(400).json({ error: 'Invalid OPML file format' });
      return;
    }

    // Extract feeds from OPML with hard depth & count bounds
    const MAX_OPML_FEEDS = 300;
    const MAX_OPML_DEPTH = 20;
    const feeds: Array<{ url: string; title?: string; folderId?: string }> = [];
    const folderMap = new Map<string, string>(); // Map OPML folder names to DB folder IDs
    let depthExceeded = false;
    let feedCapExceeded = false;

    function extractFeeds(items: any, currentFolder?: string, depth = 0) {
      if (!items) return;
      if (depth > MAX_OPML_DEPTH) {
        depthExceeded = true;
        return;
      }

      const itemArray = Array.isArray(items) ? items : [items];

      for (const item of itemArray) {
        if (feeds.length >= MAX_OPML_FEEDS) {
          feedCapExceeded = true;
          return;
        }
        const xmlUrl = item['@_xmlUrl'];
        const title = item['@_title'] || item['@_text'];
        const text = item['@_text'];

        // If it has an xmlUrl, it's a feed
        if (xmlUrl) {
          feeds.push({
            url: xmlUrl,
            title: title || text,
            folderId: currentFolder,
          });
        }

        // If it has children (outline elements), it's a folder
        if (item.outline) {
          const folderName = title || text;
          if (folderName && !xmlUrl) {
            extractFeeds(item.outline, folderName, depth + 1);
          } else {
            extractFeeds(item.outline, currentFolder, depth + 1);
          }
        }
      }
    }

    // Start extraction from body.outline
    extractFeeds(parsed.opml.body.outline);

    if (depthExceeded) {
      res.status(400).json({ error: `OPML nesting exceeds maximum depth of ${MAX_OPML_DEPTH}` });
      return;
    }
    if (feedCapExceeded) {
      res.status(400).json({ error: `OPML import is limited to ${MAX_OPML_FEEDS} feeds per upload` });
      return;
    }

    // Import feeds
    let addedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;

    for (const feedInfo of feeds) {
      try {
        // Check if user is already subscribed
        let feed = await prisma.feed.findUnique({ where: { url: feedInfo.url } });

        // If feed doesn't exist, fetch and create it
        if (!feed) {
          try {
            const feedData = await fetchFeed(feedInfo.url);
            feed = await prisma.feed.create({
              data: {
                url: feedInfo.url,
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
            console.error(`Failed to fetch feed ${feedInfo.url}:`, error);
            errorCount++;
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
          skippedCount++;
          continue;
        }

        // Handle folder creation if needed (reuse existing root folder to avoid SQLite NULL-unique duplicates)
        let dbFolderId: string | undefined;
        if (feedInfo.folderId) {
          if (folderMap.has(feedInfo.folderId)) {
            dbFolderId = folderMap.get(feedInfo.folderId);
          } else {
            const existingFolder = await prisma.folder.findFirst({
              where: {
                name: feedInfo.folderId,
                userId: req.user!.userId,
                parentId: null,
              },
            });
            const folder = existingFolder || await prisma.folder.create({
              data: {
                name: feedInfo.folderId,
                userId: req.user!.userId,
              },
            });
            folderMap.set(feedInfo.folderId, folder.id);
            dbFolderId = folder.id;
          }
        }

        // Create subscription
        await prisma.subscription.create({
          data: {
            userId: req.user!.userId,
            feedId: feed.id,
            title: feedInfo.title,
            folderId: dbFolderId,
          },
        });

        addedCount++;
      } catch (error) {
        console.error(`Error importing feed ${feedInfo.url}:`, error);
        errorCount++;
      }
    }

    res.json({
      success: true,
      summary: {
        total: feeds.length,
        added: addedCount,
        skipped: skippedCount,
        errors: errorCount,
      },
    });
  } catch (error) {
    console.error('OPML import error:', error);
    res.status(500).json({ error: 'Failed to import OPML file' });
  }
});

/**
 * GET /api/feeds/export-opml
 * Export user's feeds as OPML file
 */
router.get('/export-opml', async (req: Request, res: Response): Promise<void> => {
  try {
    // Get all user's subscriptions with folders
    const subscriptions = await prisma.subscription.findMany({
      where: { userId: req.user!.userId },
      include: {
        feed: true,
        folder: true,
      },
      orderBy: [
        { folder: { name: 'asc' } },
        { feed: { title: 'asc' } },
      ],
    });

    // Group feeds by folder
    const feedsByFolder = new Map<string | null, typeof subscriptions>();

    subscriptions.forEach(sub => {
      const folderKey = sub.folder?.name || null;
      if (!feedsByFolder.has(folderKey)) {
        feedsByFolder.set(folderKey, []);
      }
      feedsByFolder.get(folderKey)!.push(sub);
    });

    // Build OPML structure
    const outlines: any[] = [];

    // Add root-level feeds (no folder)
    const rootFeeds = feedsByFolder.get(null) || [];
    rootFeeds.forEach(sub => {
      outlines.push({
        text: sub.title || sub.feed.title,
        title: sub.title || sub.feed.title,
        type: 'rss',
        xmlUrl: sub.feed.url,
        htmlUrl: sub.feed.siteUrl || sub.feed.url,
      });
    });

    // Add folders with their feeds
    feedsByFolder.forEach((subs, folderName) => {
      if (folderName === null) return; // Skip root feeds (already added)

      const folderOutlines = subs.map(sub => ({
        text: sub.title || sub.feed.title,
        title: sub.title || sub.feed.title,
        type: 'rss',
        xmlUrl: sub.feed.url,
        htmlUrl: sub.feed.siteUrl || sub.feed.url,
      }));

      outlines.push({
        text: folderName,
        title: folderName,
        _children: folderOutlines,
      });
    });

    // Generate OPML
    const header = {
      title: 'ourss Feed Subscriptions',
      dateCreated: new Date(),
      ownerName: req.user!.username,
    };

    const opmlXml = Opml(header, outlines);

    // Set headers for file download
    res.setHeader('Content-Type', 'text/x-opml');
    res.setHeader('Content-Disposition', `attachment; filename="ourss-feeds-${new Date().toISOString().split('T')[0]}.opml"`);
    res.send(opmlXml);
  } catch (error) {
    console.error('OPML export error:', error);
    res.status(500).json({ error: 'Failed to export OPML file' });
  }
});

/**
 * POST /api/feeds/detect
 * Detect RSS/Atom feeds from a URL
 */
router.post('/detect', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      url: feedUrlInput,
    });

    const { url } = schema.parse(req.body);

    // Common feed paths to check
    const feedPaths = [
      '',
      '/feed',
      '/rss',
      '/feed.xml',
      '/rss.xml',
      '/atom.xml',
      '/index.xml',
      '/feed.rss',
      '/feeds/all.atom.xml',
      '/feeds/posts/default',
    ];

    const feedUrls: string[] = [];

    // First, try to fetch the main page and look for feed links
    try {
      const response = await safeFetch(url, {
        headers: { 'User-Agent': 'ourss Feed Reader' },
        timeoutMs: 10000, maxBytes: 1024 * 1024
      });

      if (response.ok) {
        const html = await response.text();

        // Look for RSS/Atom link elements in HTML using linear-time bounded tag matching (no ReDoS)
        const tagRegex = /<link\b[^>]{1,2048}>/gi;
        let tagMatch;

        while ((tagMatch = tagRegex.exec(html)) !== null) {
          const tag = tagMatch[0];
          const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
          const typeVal = (typeMatch?.[1] || typeMatch?.[2] || '').toLowerCase();
          if (typeVal !== 'application/rss+xml' && typeVal !== 'application/atom+xml') continue;

          const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
          let feedUrl = hrefMatch?.[1] || hrefMatch?.[2];
          if (!feedUrl) continue;

          try {
            const resolved = new URL(feedUrl, url);
            if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
            feedUrl = resolved.toString();
          } catch {
            continue;
          }

          if (!feedUrls.includes(feedUrl)) {
            feedUrls.push(feedUrl);
          }
        }
      }
    } catch (error) {
      console.log('Could not fetch main page for feed detection:', error);
    }

    // If no feeds found in HTML, try common feed paths
    if (feedUrls.length === 0) {
      const baseUrl = url.endsWith('/') ? url.slice(0, -1) : url;

      for (const path of feedPaths) {
        const testUrl = baseUrl + path;

        try {
          const response = await safeFetch(testUrl, {
            method: 'HEAD',
            headers: { 'User-Agent': 'ourss Feed Reader' },
            timeoutMs: 5000
          });

          if (response.ok) {
            const contentType = response.headers.get('content-type');
            if (contentType && (
              contentType.includes('xml') ||
              contentType.includes('rss') ||
              contentType.includes('atom')
            )) {
              feedUrls.push(testUrl);
            }
          }
        } catch (error) {
          // Ignore errors for individual feed path checks
        }
      }
    }

    // Remove duplicates and validate feeds
    const validFeeds = [];
    const uniqueUrls = [...new Set(feedUrls)];

    for (const feedUrl of uniqueUrls.slice(0, 5)) { // Limit to 5 feeds max
      try {
        const feedData = await fetchFeed(feedUrl);
        validFeeds.push({
          url: feedUrl,
          title: feedData.title,
          description: feedData.description,
        });
      } catch (error) {
        // Feed is not valid, skip it
      }
    }

    res.json({ feeds: validFeeds });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Feed detection error:', error);
    res.status(500).json({ error: 'Failed to detect feeds' });
  }
});

export default router;
