import { safeFetch } from '../../utils/safeFetch';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database';

const router = Router();

// ============================================
// ANNOUNCEMENT MANAGEMENT
// ============================================

/**
 * GET /api/admin/announcements
 * List all announcements with optional filtering
 */
router.get('/announcements', async (req: Request, res: Response): Promise<void> => {
  try {
    const isActive = req.query.active === 'true' ? true : req.query.active === 'false' ? false : undefined;

    const where: any = {};
    if (isActive !== undefined) {
      where.isActive = isActive;
    }

    const announcements = await prisma.announcement.findMany({
      where,
      select: {
        id: true,
        title: true,
        content: true,
        type: true,
        priority: true,
        isActive: true,
        startsAt: true,
        expiresAt: true,
        targetRole: true,
        createdAt: true,
        updatedAt: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
        _count: {
          select: {
            dismissals: true,
          },
        },
      },
      orderBy: [
        { priority: 'desc' },
        { createdAt: 'desc' },
      ],
    });

    res.json({ announcements });
  } catch (error) {
    console.error('Get announcements error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/announcements
 * Create a new announcement
 */
router.post('/announcements', async (req: Request, res: Response): Promise<void> => {
  try {
    const announcementSchema = z.object({
      title: z.string().min(1).max(200),
      content: z.string().min(1), // Markdown content
      type: z.enum(['modal', 'notification']).default('modal'),
      priority: z.number().int().default(0),
      isActive: z.boolean().default(true),
      startsAt: z.string().datetime().optional(),
      expiresAt: z.string().datetime().optional().nullable(),
      targetRole: z.enum(['user', 'admin']).optional().nullable(),
    });

    const validatedData = announcementSchema.parse(req.body);

    const announcement = await prisma.announcement.create({
      data: {
        title: validatedData.title,
        content: validatedData.content,
        type: validatedData.type,
        priority: validatedData.priority,
        isActive: validatedData.isActive,
        startsAt: validatedData.startsAt ? new Date(validatedData.startsAt) : new Date(),
        expiresAt: validatedData.expiresAt ? new Date(validatedData.expiresAt) : null,
        targetRole: validatedData.targetRole || null,
        createdById: req.user!.userId,
      },
      select: {
        id: true,
        title: true,
        content: true,
        type: true,
        priority: true,
        isActive: true,
        startsAt: true,
        expiresAt: true,
        targetRole: true,
        createdAt: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
      },
    });

    res.status(201).json(announcement);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Create announcement error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/admin/announcements/:id
 * Update an existing announcement
 */
router.patch('/announcements/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const updateSchema = z.object({
      title: z.string().min(1).max(200).optional(),
      content: z.string().min(1).optional(),
      type: z.enum(['modal', 'notification']).optional(),
      priority: z.number().int().optional(),
      isActive: z.boolean().optional(),
      startsAt: z.string().datetime().optional(),
      expiresAt: z.string().datetime().optional().nullable(),
      targetRole: z.enum(['user', 'admin']).optional().nullable(),
    });

    const validatedData = updateSchema.parse(req.body);

    // Build update data
    const updateData: any = {};
    if (validatedData.title !== undefined) updateData.title = validatedData.title;
    if (validatedData.content !== undefined) updateData.content = validatedData.content;
    if (validatedData.type !== undefined) updateData.type = validatedData.type;
    if (validatedData.priority !== undefined) updateData.priority = validatedData.priority;
    if (validatedData.isActive !== undefined) updateData.isActive = validatedData.isActive;
    if (validatedData.startsAt !== undefined) updateData.startsAt = new Date(validatedData.startsAt);
    if (validatedData.expiresAt !== undefined) updateData.expiresAt = validatedData.expiresAt ? new Date(validatedData.expiresAt) : null;
    if (validatedData.targetRole !== undefined) updateData.targetRole = validatedData.targetRole;

    const announcement = await prisma.announcement.update({
      where: { id: req.params.id },
      data: updateData,
      select: {
        id: true,
        title: true,
        content: true,
        type: true,
        priority: true,
        isActive: true,
        startsAt: true,
        expiresAt: true,
        targetRole: true,
        createdAt: true,
        updatedAt: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            displayName: true,
          },
        },
      },
    });

    res.json(announcement);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update announcement error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/admin/announcements/:id
 * Delete an announcement
 */
router.delete('/announcements/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    await prisma.announcement.delete({
      where: { id: req.params.id },
    });

    res.status(204).send();
  } catch (error) {
    console.error('Delete announcement error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/comments/migrate-links
 * Process existing comments to extract URLs and detect RSS feeds
 */
router.post('/comments/migrate-links', async (_req: Request, res: Response): Promise<void> => {
  try {
    // Import the helper functions from comments route
    const RSSParser = (await import('rss-parser')).default;
    const parser = new RSSParser();

    function extractURLs(text: string): string[] {
      const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;
      const matches = text.match(urlRegex) || [];
      return matches.map(url => {
        if (url.startsWith('www.')) {
          return `https://${url}`;
        }
        return url;
      });
    }

    async function detectFeedForURL(url: string): Promise<{ url: string; feedUrl?: string; title?: string } | null> {
      try {
        // Try the URL directly as a feed
        try {
          const feed = await parser.parseString(await (await safeFetch(url, { timeoutMs: 5000 })).text());
          return {
            url,
            feedUrl: url,
            title: feed.title || undefined
          };
        } catch (directFeedError) {
          // Not a direct feed, try to find feed links in HTML
        }

        // Fetch the page and look for feed links
        const response = await safeFetch(url, { timeoutMs: 5000, maxBytes: 1024 * 1024 });
        const html = await response.text();

        // Look for RSS/Atom feed links in HTML
        const feedLinkRegex = /<link[^>]*(?:type=["']application\/(?:rss|atom)\+xml["']|rel=["']alternate["'])[^>]*>/gi;
        const feedLinks = html.match(feedLinkRegex) || [];

        for (const linkTag of feedLinks) {
          const hrefMatch = linkTag.match(/href=["']([^"']+)["']/i);
          if (hrefMatch) {
            let feedUrl = hrefMatch[1];

            // Convert relative URLs to absolute
            if (feedUrl.startsWith('/')) {
              const urlObj = new URL(url);
              feedUrl = `${urlObj.protocol}//${urlObj.host}${feedUrl}`;
            }

            // Try to parse this feed
            try {
              const feed = await parser.parseString(await (await safeFetch(feedUrl, { timeoutMs: 5000 })).text());
              return {
                url,
                feedUrl,
                title: feed.title || undefined
              };
            } catch (e) {
              continue;
            }
          }
        }

        // No feed found
        return { url };
      } catch (error) {
        console.error(`Failed to detect feed for ${url}:`, error);
        return { url };
      }
    }

    // Get all comments that don't have links processed yet
    const comments = await prisma.comment.findMany({
      where: {
        links: null,
      },
      select: {
        id: true,
        content: true,
      },
    });

    if (comments.length === 0) {
      res.json({
        success: true,
        message: 'No comments to process',
        processed: 0,
        withFeeds: 0,
      });
      return;
    }

    let processed = 0;
    let withFeeds = 0;

    // Process comments in batches to avoid overwhelming the system
    for (const comment of comments) {
      const urls = extractURLs(comment.content);

      if (urls.length > 0) {
        const linkPromises = urls.map(url => detectFeedForURL(url));
        const detectedLinks = await Promise.all(linkPromises);

        // Filter to only include links that have a feed
        const links = detectedLinks.filter(link => link && link.feedUrl) as any[];

        if (links.length > 0) {
          await prisma.comment.update({
            where: { id: comment.id },
            data: {
              links: JSON.stringify(links),
            },
          });
          withFeeds++;
        } else {
          // Mark as processed even if no feeds found
          await prisma.comment.update({
            where: { id: comment.id },
            data: {
              links: JSON.stringify([]),
            },
          });
        }
      } else {
        // Mark as processed (no URLs found)
        await prisma.comment.update({
          where: { id: comment.id },
          data: {
            links: JSON.stringify([]),
          },
        });
      }

      processed++;
    }

    res.json({
      success: true,
      message: `Processed ${processed} comments`,
      processed,
      withFeeds,
    });
  } catch (error) {
    console.error('Migrate comment links error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
