import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { excludedUsers } from '../services/moderationService';
import { executeArticleSearch } from '../services/searchService';
import { normalizeSmallWebDomain } from '../services/smallwebService';
import type { ProvenanceBadge } from '../services/humanWebService';

const router = Router();
router.use(authenticate);

const cadenceEnum = z.enum(['today', 'lens', 'digest']);

const createLensSchema = z.object({
  name: z.string().trim().min(1).max(80),
  query: z.string().trim().min(1).max(500),
  description: z.string().trim().max(300).optional().nullable(),
  cadence: cadenceEnum.default('lens'),
  isShared: z.boolean().default(false),
});

const updateLensSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  query: z.string().trim().min(1).max(500).optional(),
  description: z.string().trim().max(300).optional().nullable(),
  cadence: cadenceEnum.optional(),
  isShared: z.boolean().optional(),
});

const userSelect = {
  id: true,
  username: true,
  displayName: true,
  avatar: true,
} as const;

const lensInclude = {
  user: { select: userSelect },
  _count: { select: { pins: true } },
} as const;

function withHttpScheme(input: string): string {
  const trimmed = input.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .transform(withHttpScheme)
  .pipe(z.string().url())
  .refine(val => {
    try {
      const p = new URL(val).protocol;
      return p === 'http:' || p === 'https:';
    } catch {
      return false;
    }
  }, 'URL must use http or https');

const optionalHttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .optional()
  .nullable()
  .transform(val => {
    if (!val) return null;
    return withHttpScheme(val);
  })
  .refine(val => {
    if (val === null) return true;
    try {
      const p = new URL(val).protocol;
      return p === 'http:' || p === 'https:';
    } catch {
      return false;
    }
  }, 'URL must use http or https');

const provenanceBadgeSchema = z.object({
  kind: z.enum([
    'smallweb',
    'blogroll',
    'footnote',
    'marginalia',
    'arena',
    'hn',
    'scholar',
    'rss',
    'craft',
  ]),
  label: z.string().trim().min(1).max(120),
  detail: z.string().trim().max(240).optional(),
});

const pinArticleSchema = z.object({
  url: httpUrlSchema,
  domain: z.string().trim().max(255).optional(),
  title: z.string().trim().min(1).max(400),
  excerpt: z.string().trim().max(2000).optional().nullable(),
  author: z.string().trim().max(200).optional().nullable(),
  siteName: z.string().trim().max(200).optional().nullable(),
  siteUrl: optionalHttpUrlSchema,
  feedUrl: optionalHttpUrlSchema,
  publishedAt: z.union([z.string().trim(), z.date()]).optional().nullable(),
  note: z.string().trim().max(1000).optional().nullable(),
  badges: z.array(provenanceBadgeSchema).max(12).optional(),
});

function parsePinBadges(badgesJson: string | null | undefined): ProvenanceBadge[] {
  if (!badgesJson) return [];
  try {
    const parsed = JSON.parse(badgesJson);
    return Array.isArray(parsed) ? (parsed as ProvenanceBadge[]) : [];
  } catch {
    return [];
  }
}

function serializePinnedArticle<
  T extends {
    badgesJson: string | null;
    publishedAt: Date | null;
    createdAt: Date;
  }
>(pin: T) {
  const { badgesJson, ...rest } = pin;
  return {
    ...rest,
    publishedAt: pin.publishedAt ? pin.publishedAt.toISOString() : null,
    createdAt: pin.createdAt.toISOString(),
    badges: parsePinBadges(badgesJson),
  };
}

/**
 * GET /api/lenses
 * List current user's saved lenses + shared community lenses
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const excluded = await excludedUsers(userId);

    const { q, limit, offset } = z.object({
      q: z.string().trim().max(500).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    const where = {
      isShared: true,
      userId: { notIn: [userId, ...excluded] },
      OR: q ? [
        { name: { contains: q } },
        { description: { contains: q } },
        { user: { username: { contains: q } } },
        { user: { displayName: { contains: q } } },
      ] : undefined,
    };
    const [mine, community, total] = await Promise.all([
      prisma.savedLens.findMany({
        where: { userId },
        include: lensInclude,
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.savedLens.findMany({
        where,
        include: lensInclude,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
      }),
      prisma.savedLens.count({ where }),
    ]);

    res.json({ mine, community, total, limit, offset, hasMore: offset + community.length < total });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Invalid lens filters', details: error.issues });
      return;
    }
    console.error('Get lenses error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/lenses
 * Save a structured search query as a reusable Lens
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const data = createLensSchema.parse(req.body);
    const lens = await prisma.savedLens.create({
      data: {
        userId: req.user!.userId,
        name: data.name,
        query: data.query,
        description: data.description ?? null,
        cadence: data.cadence,
        isShared: data.isShared,
      },
      include: lensInclude,
    });

    res.status(201).json(lens);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Create lens error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PATCH /api/lenses/:id
 * Owner-only update of a saved lens
 */
router.patch('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const data = updateLensSchema.parse(req.body);

    const existing = await prisma.savedLens.findUnique({
      where: { id: req.params.id },
    });

    if (!existing) {
      res.status(404).json({ error: 'Lens not found' });
      return;
    }

    if (existing.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const updated = await prisma.savedLens.update({
      where: { id: existing.id },
      data,
      include: lensInclude,
    });

    res.json(updated);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Update lens error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/lenses/:id
 * Owner-only delete of a saved lens
 */
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const existing = await prisma.savedLens.findUnique({
      where: { id: req.params.id },
    });

    if (!existing) {
      res.status(404).json({ error: 'Lens not found' });
      return;
    }

    if (existing.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    await prisma.savedLens.delete({ where: { id: existing.id } });
    res.status(204).send();
  } catch (error) {
    console.error('Delete lens error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/lenses/:id/articles
 * Execute a saved lens's structured query through the unified FTS5 search engine
 */
router.get('/:id/articles', async (req: Request, res: Response): Promise<void> => {
  try {
    const params = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(30),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .parse(req.query);

    const userId = req.user!.userId;
    const excluded = await excludedUsers(userId);

    const lens = await prisma.savedLens.findUnique({
      where: { id: req.params.id },
      include: lensInclude,
    });

    if (!lens) {
      res.status(404).json({ error: 'Lens not found' });
      return;
    }

    const isOwner = lens.userId === userId;
    if (!isOwner && (!lens.isShared || excluded.includes(lens.userId))) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const [result, rawPins] = await Promise.all([
      executeArticleSearch(userId, lens.query, {
        limit: params.limit,
        offset: params.offset,
      }),
      prisma.pinnedLensArticle.findMany({
        where: { lensId: lens.id },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    res.json({
      lens,
      articles: result.articles,
      pinnedArticles: rawPins.map(serializePinnedArticle),
      total: result.total,
      hasMore: result.hasMore,
      limit: result.limit,
      offset: result.offset,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Execute lens error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/lenses/:id/pins
 * Owner-only upsert of an outside or Human Web article pinned to a Lens reading table
 */
router.post('/:id/pins', async (req: Request, res: Response): Promise<void> => {
  try {
    const data = pinArticleSchema.parse(req.body);

    const lens = await prisma.savedLens.findUnique({
      where: { id: req.params.id },
      select: { id: true, userId: true },
    });

    if (!lens) {
      res.status(404).json({ error: 'Lens not found' });
      return;
    }

    if (lens.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const derivedDomain =
      normalizeSmallWebDomain(data.domain) ||
      normalizeSmallWebDomain(data.url) ||
      new URL(data.url).hostname.toLowerCase().replace(/^www\./, '');

    let parsedPublishedAt: Date | null = null;
    if (data.publishedAt) {
      const candidate = data.publishedAt instanceof Date ? data.publishedAt : new Date(data.publishedAt);
      if (!Number.isNaN(candidate.getTime())) {
        parsedPublishedAt = candidate;
      }
    }

    const badgesJson = data.badges ? JSON.stringify(data.badges) : null;

    const pin = await prisma.pinnedLensArticle.upsert({
      where: {
        lensId_url: {
          lensId: lens.id,
          url: data.url,
        },
      },
      create: {
        lensId: lens.id,
        userId: req.user!.userId,
        url: data.url,
        domain: derivedDomain,
        title: data.title,
        excerpt: data.excerpt ?? null,
        author: data.author ?? null,
        siteName: data.siteName ?? null,
        siteUrl: data.siteUrl ?? null,
        feedUrl: data.feedUrl ?? null,
        publishedAt: parsedPublishedAt,
        note: data.note ?? null,
        badgesJson,
      },
      update: {
        domain: derivedDomain,
        title: data.title,
        excerpt: data.excerpt !== undefined ? data.excerpt : undefined,
        author: data.author !== undefined ? data.author : undefined,
        siteName: data.siteName !== undefined ? data.siteName : undefined,
        siteUrl: data.siteUrl !== undefined ? data.siteUrl : undefined,
        feedUrl: data.feedUrl !== undefined ? data.feedUrl : undefined,
        publishedAt: data.publishedAt !== undefined ? parsedPublishedAt : undefined,
        note: data.note !== undefined ? data.note : undefined,
        badgesJson: data.badges !== undefined ? badgesJson : undefined,
      },
    });

    res.status(201).json(serializePinnedArticle(pin));
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Pin lens article error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/lenses/:id/pins/:pinId
 * Owner-only removal of a pinned article from a Lens reading table
 */
router.delete('/:id/pins/:pinId', async (req: Request, res: Response): Promise<void> => {
  try {
    const lens = await prisma.savedLens.findUnique({
      where: { id: req.params.id },
      select: { id: true, userId: true },
    });

    if (!lens) {
      res.status(404).json({ error: 'Lens not found' });
      return;
    }

    if (lens.userId !== req.user!.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const existingPin = await prisma.pinnedLensArticle.findFirst({
      where: { id: req.params.pinId, lensId: lens.id },
      select: { id: true },
    });

    if (!existingPin) {
      res.status(404).json({ error: 'Pinned article not found' });
      return;
    }

    await prisma.pinnedLensArticle.delete({ where: { id: existingPin.id } });
    res.status(204).send();
  } catch (error) {
    console.error('Delete lens pin error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
