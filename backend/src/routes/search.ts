import { Prisma } from '@prisma/client';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { excludedUsers } from '../services/moderationService';
import { executeArticleSearch } from '../services/searchService';
import {
  extractCommunityFootnotes,
  getFeedCadenceMap,
  resolveDiscovery,
  DiscoveryCandidate,
  DiscoveryResolution,
} from '../services/discoveryService';
import { getDirectoryTopics } from '../data/indieDirectory';
import { hasDiscoveryIntent } from '../utils/queryParser';
import { NOT_CLIP_FEED } from '../utils/clipFeed';

const router = Router();
router.use(authenticate);

/**
 * GET /api/search/facets
 * Dynamic <datalist> autocomplete metadata for <rich-input>
 */
router.get('/facets', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const excluded = await excludedUsers(userId);

    const [
      userSubs,
      allFeeds,
      peopleRows,
      folders,
      citedSources,
      myLenses,
      communityLenses,
    ] = await Promise.all([
      prisma.subscription.findMany({
        where: { userId },
        select: { feedId: true, title: true, cadence: true, id: true },
      }),
      prisma.feed.findMany({
        where: NOT_CLIP_FEED,
        include: { _count: { select: { subscriptions: true } } },
        orderBy: [{ subscriptions: { _count: 'desc' } }, { title: 'asc' }],
        take: 200,
      }),
      prisma.user.findMany({
        where: { suspended: false, id: { notIn: excluded } },
        select: {
          id: true,
          username: true,
          displayName: true,
          avatar: true,
          _count: { select: { subscriptions: true } },
        },
        orderBy: { username: 'asc' },
        take: 100,
      }),
      prisma.folder.findMany({
        where: { userId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      extractCommunityFootnotes(userId),
      prisma.savedLens.findMany({
        where: { userId },
        include: {
          user: { select: { id: true, username: true, displayName: true, avatar: true } },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.savedLens.findMany({
        where: { isShared: true, userId: { notIn: [userId, ...excluded] } },
        include: {
          user: { select: { id: true, username: true, displayName: true, avatar: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 40,
      }),
    ]);

    const subMap = new Map(userSubs.map(s => [s.feedId, s]));
    const subscribedFeedIds = userSubs.map(s => s.feedId);

    // Single grouped unread count query for subscribed feeds
    const unreadMap = new Map<string, number>();
    if (subscribedFeedIds.length > 0) {
      const rows = await prisma.$queryRaw<Array<{ feedId: string; unreadCount: bigint | number }>>`
        SELECT a.feedId AS feedId, COUNT(*) AS unreadCount
        FROM articles a
        LEFT JOIN read_articles r ON r.articleId = a.id AND r.userId = ${userId}
        WHERE a.feedId IN (${Prisma.join(subscribedFeedIds)})
          AND a.archivedAt IS NULL
          AND r.id IS NULL
        GROUP BY a.feedId
      `;
      for (const row of rows) {
        unreadMap.set(row.feedId, Number(row.unreadCount));
      }
    }

    // Sort user's subscribed feeds first, then other community feeds by popularity
    const feeds = allFeeds
      .map(feed => {
        const sub = subMap.get(feed.id);
        return {
          id: feed.id,
          title: sub?.title || feed.title,
          originalTitle: feed.title,
          url: feed.url,
          siteUrl: feed.siteUrl,
          imageUrl: feed.imageUrl,
          unreadCount: sub ? unreadMap.get(feed.id) ?? 0 : 0,
          isSubscribed: Boolean(sub),
          subscriptionId: sub?.id ?? null,
          cadence: sub?.cadence ?? null,
          subscriberCount: feed._count.subscriptions,
        };
      })
      .sort((a, b) => {
        if (a.isSubscribed !== b.isSubscribed) return a.isSubscribed ? -1 : 1;
        return b.unreadCount - a.unreadCount || a.title.localeCompare(b.title);
      });

    const people = peopleRows.map(p => ({
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      avatar: p.avatar,
      feedCount: p._count.subscriptions,
    }));

    const topicCounts = getDirectoryTopics();
    const topics = topicCounts.map(t => t.topic);

    const cited = citedSources.slice(0, 20).map(s => ({
      id: s.id,
      title: s.title,
      url: s.url,
      feedUrl: s.feedUrl,
      citedCount: s.citedCount,
      isSubscribed: s.isSubscribed,
    }));

    const lenses = [
      ...myLenses.map(l => ({ ...l, isMine: true })),
      ...communityLenses.map(l => ({ ...l, isMine: false })),
    ];

    res.json({
      feeds,
      people,
      folders,
      topics,
      topicCounts,
      cited,
      lenses,
    });
  } catch (error) {
    console.error('Get search facets error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/search?q=...&limit=30&offset=0
 * Unified internal FTS5 + structured filter + community + outbound discovery search
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      q: z.string().max(600).default(''),
      limit: z.coerce.number().int().min(1).max(100).default(30),
      offset: z.coerce.number().int().min(0).default(0),
    });

    const { q, limit, offset } = schema.parse(req.query);
    const userId = req.user!.userId;
    const excluded = await excludedUsers(userId);

    const articleResult = await executeArticleSearch(userId, q, { limit, offset });
    const { parsed } = articleResult;

    const entityQuery =
      parsed.freeText ||
      parsed.internalFilters.find(f => ['feed', 'from', 'person'].includes(f.key) && !f.negated)?.value ||
      parsed.discoveryFilters.find(f => ['find', 'topic', 'readby'].includes(f.key) && !f.negated)?.value ||
      '';

    const shouldDiscover =
      Boolean(parsed.raw) &&
      (hasDiscoveryIntent(parsed) || (articleResult.articles.length < 3 && parsed.freeText.length >= 2));

    const [userSubs, localFeeds, peopleRows, lensRows, discoveryRes] = await Promise.all([
      prisma.subscription.findMany({
        where: { userId },
        select: { id: true, feedId: true, cadence: true, title: true },
      }),
      entityQuery
        ? prisma.feed.findMany({
            where: {
              AND: [
                NOT_CLIP_FEED,
                {
                  OR: [
                    { title: { contains: entityQuery } },
                    { description: { contains: entityQuery } },
                    { siteUrl: { contains: entityQuery } },
                  ],
                },
              ],
            },
            include: { _count: { select: { subscriptions: true } } },
            take: 10,
          })
        : Promise.resolve([]),
      entityQuery
        ? prisma.user.findMany({
            where: {
              suspended: false,
              id: { notIn: excluded },
              OR: [
                { username: { contains: entityQuery.replace(/^@/, '') } },
                { displayName: { contains: entityQuery } },
              ],
            },
            select: {
              id: true,
              username: true,
              displayName: true,
              avatar: true,
              bio: true,
              _count: { select: { subscriptions: true } },
            },
            take: 8,
          })
        : Promise.resolve([]),
      entityQuery
        ? prisma.savedLens.findMany({
            where: {
              AND: [
                {
                  OR: [
                    { userId },
                    { isShared: true, userId: { notIn: excluded } },
                  ],
                },
                {
                  OR: [
                    { name: { contains: entityQuery } },
                    { query: { contains: entityQuery } },
                    { description: { contains: entityQuery } },
                  ],
                },
              ],
            },
            include: {
              user: { select: { id: true, username: true, displayName: true, avatar: true } },
            },
            orderBy: { updatedAt: 'desc' },
            take: 8,
          })
        : Promise.resolve([]),
      shouldDiscover ? resolveDiscovery(q, userId) : Promise.resolve<DiscoveryResolution | null>(null),
    ]);

    const subMap = new Map(userSubs.map(s => [s.feedId, s]));
    const cadenceMap = await getFeedCadenceMap(localFeeds.map(f => f.id));

    const feeds = localFeeds.map(feed => {
      const sub = subMap.get(feed.id);
      const cad = cadenceMap.get(feed.id);
      return {
        id: feed.id,
        url: feed.url,
        title: sub?.title || feed.title,
        originalTitle: feed.title,
        description: feed.description,
        siteUrl: feed.siteUrl,
        imageUrl: feed.imageUrl,
        subscriberCount: feed._count.subscriptions,
        isSubscribed: Boolean(sub),
        subscriptionId: sub?.id ?? null,
        cadence: sub?.cadence ?? null,
        cadenceLabel: cad?.cadenceLabel ?? null,
      };
    });

    const people = peopleRows.map(p => ({
      id: p.id,
      username: p.username,
      displayName: p.displayName,
      avatar: p.avatar,
      bio: p.bio,
      feedCount: p._count.subscriptions,
    }));

    const lenses = lensRows.map(l => ({
      ...l,
      isMine: l.userId === userId,
    }));

    const discovery: DiscoveryCandidate[] = discoveryRes ? discoveryRes.candidates : [];

    res.json({
      query: articleResult.query,
      parsed: articleResult.parsed,
      articles: articleResult.articles,
      feeds,
      people,
      lenses,
      discovery,
      discoveryMeta: discoveryRes
        ? {
            mode: discoveryRes.mode,
            footnotes: discoveryRes.footnotes,
            communityFeeds: discoveryRes.communityFeeds,
            platformResults: discoveryRes.platformResults,
            directoryResults: discoveryRes.directoryResults,
          }
        : undefined,
      total: articleResult.total,
      hasMore: articleResult.hasMore,
      limit: articleResult.limit,
      offset: articleResult.offset,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Validation failed', details: error.issues });
      return;
    }
    console.error('Search error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
