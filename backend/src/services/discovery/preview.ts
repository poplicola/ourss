import { NOT_CLIP_FEED } from '../../utils/clipFeed';
import { prisma } from '../../config/database';
import { fetchFeed } from '../feedFetcher';
import { excludedUsers } from '../moderationService';
import {
  indieDirectory,
  findDirectoryEntryByDomain,
  searchIndieDirectory,
} from '../../data/indieDirectory';
import {
  parseRichQuery,
  looksLikeBareDomain,
  looksLikeMastodonHandle,
  DiscoveryKeyword,
} from '../../utils/queryParser';
import {
  CommunityReader,
  DiscoveryCandidate,
  DiscoveryResolution,
  FeedPreviewResult,
  FootnoteSource,
  computeCadenceLabel,
  getFeedCadenceMap,
  getUserSubscriptionLookup,
  matchUserSub,
  normalizeFeedUrlKey,
  normalizeHost,
  normalizeUrlWithScheme,
  stripHtmlToText,
} from './types';
import { resolvePlatformFeed, sniffSiteFeeds } from './platformResolvers';
import { extractCommunityFootnotes, footnoteToCandidate } from './footnotes';

/**
 * Preview any feed (local already-known feed or live remote URL) before subscribing.
 * Never persists the feed or mutates user subscriptions.
 */
export async function previewFeed(rawUrl: string, userId: string): Promise<FeedPreviewResult> {
  const normalizedUrl = normalizeUrlWithScheme(rawUrl);
  const excluded = await excludedUsers(userId);
  const subLookup = await getUserSubscriptionLookup(userId);

  // Check if feed already exists locally (exact or trailing-slash variant)
  const altUrl = normalizedUrl.endsWith('/') ? normalizedUrl.slice(0, -1) : `${normalizedUrl}/`;
  const existingFeed = await prisma.feed.findFirst({
    where: { AND: [NOT_CLIP_FEED, { OR: [{ url: normalizedUrl }, { url: altUrl }] }] },
    include: {
      subscriptions: {
        where: { userId: { notIn: excluded } },
        include: {
          user: { select: { id: true, username: true, displayName: true, avatar: true } },
        },
        take: 12,
      },
      _count: { select: { articles: true } },
    },
  });

  const directoryEntry = findDirectoryEntryByDomain(normalizedUrl);

  if (existingFeed) {
    const recentArticles = await prisma.article.findMany({
      where: { feedId: existingFeed.id },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: 10,
      select: { id: true, title: true, url: true, publishedAt: true, createdAt: true, excerpt: true, content: true },
    });

    const host = normalizeHost(existingFeed.url) || '';
    const isSyntheticHost = host.endsWith('.invalid') || host.endsWith('.test');

    // If local feed exists with real articles (or synthetic local fixture), return instant rich preview
    if (recentArticles.length > 0 || isSyntheticHost) {
      const dates = recentArticles.map(a => a.publishedAt ?? a.createdAt);
      const subState = matchUserSub(subLookup, existingFeed.url, existingFeed.siteUrl, existingFeed.id);
      const communityReaders: CommunityReader[] = existingFeed.subscriptions.map(s => s.user);
      const lastPostAt = dates.length > 0 ? dates[0].toISOString() : null;

      return {
        url: existingFeed.url,
        feedId: existingFeed.id,
        title: existingFeed.title,
        description: existingFeed.description ?? directoryEntry?.description ?? null,
        siteUrl: existingFeed.siteUrl ?? directoryEntry?.siteUrl ?? null,
        imageUrl: existingFeed.imageUrl ?? null,
        postCount: existingFeed._count.articles,
        cadenceLabel: computeCadenceLabel(dates),
        lastPostAt,
        recentPosts: recentArticles.slice(0, 6).map(a => ({
          id: a.id,
          title: a.title,
          url: a.url,
          publishedAt: (a.publishedAt ?? a.createdAt).toISOString(),
          excerpt: (a.excerpt || stripHtmlToText(a.content)).slice(0, 260),
        })),
        communityReaders,
        isSubscribed: subState.isSubscribed,
        subscriptionId: subState.subscriptionId,
        currentCadence: subState.currentCadence,
      };
    }
  }

  // Otherwise live-fetch via safeFetch-backed fetchFeed (sniffing HTML if user passed a site root)
  let targetFeedUrl = normalizedUrl;
  let feedData;
  try {
    feedData = await fetchFeed(targetFeedUrl);
  } catch (directError) {
    const sniffed = await sniffSiteFeeds(normalizedUrl);
    const firstFeed = sniffed.find(c => Boolean(c.feedUrl) && c.feedUrl !== normalizedUrl);
    if (firstFeed?.feedUrl) {
      targetFeedUrl = firstFeed.feedUrl;
      feedData = await fetchFeed(targetFeedUrl);
    } else {
      throw directError;
    }
  }

  const dates = feedData.articles
    .map(a => a.publishedAt)
    .filter((d): d is Date => Boolean(d));
  dates.sort((a, b) => b.getTime() - a.getTime());

  const subState = matchUserSub(subLookup, targetFeedUrl, feedData.siteUrl, existingFeed?.id ?? null);
  const communityReaders: CommunityReader[] = existingFeed
    ? existingFeed.subscriptions.map(s => s.user)
    : [];

  return {
    url: targetFeedUrl,
    feedId: existingFeed?.id ?? null,
    title: feedData.title || directoryEntry?.title || 'Untitled Feed',
    description: feedData.description ?? directoryEntry?.description ?? null,
    siteUrl: feedData.siteUrl ?? directoryEntry?.siteUrl ?? null,
    imageUrl: feedData.imageUrl ?? null,
    postCount: feedData.articles.length,
    cadenceLabel: computeCadenceLabel(dates),
    lastPostAt: dates[0] ? dates[0].toISOString() : null,
    recentPosts: feedData.articles.slice(0, 6).map(a => ({
      title: a.title,
      url: a.url,
      publishedAt: a.publishedAt ? a.publishedAt.toISOString() : null,
      excerpt: (a.excerpt || stripHtmlToText(a.content)).slice(0, 260),
    })),
    communityReaders,
    isSubscribed: subState.isSubscribed,
    subscriptionId: subState.subscriptionId,
    currentCadence: subState.currentCadence,
  };
}

/**
 * 3-tier unified discovery resolver powering `GET /api/discover/resolve` and
 * the outbound discovery section of `GET /api/search`.
 */
export async function resolveDiscovery(
  rawQuery: string,
  userId: string
): Promise<DiscoveryResolution> {
  const query = (rawQuery || '').trim();
  const parsed = parseRichQuery(query);
  const [excluded, subLookup] = await Promise.all([
    excludedUsers(userId),
    getUserSubscriptionLookup(userId),
  ]);

  const platformResults: DiscoveryCandidate[] = [];
  const communityFeeds: DiscoveryCandidate[] = [];
  const directoryResults: DiscoveryCandidate[] = [];
  let footnotes: FootnoteSource[] = [];

  const platformKeys = new Set<DiscoveryKeyword>([
    'youtube',
    'mastodon',
    'bluesky',
    'podcast',
    'reddit',
    'substack',
    'github',
    'arxiv',
    'news',
    'web',
  ]);

  // Determine mode
  let mode = 'find';
  const firstDisc = parsed.discoveryFilters[0];
  if (firstDisc) {
    if (platformKeys.has(firstDisc.key)) mode = firstDisc.key;
    else if (firstDisc.key === 'site' || firstDisc.key === 'url') mode = 'site';
    else mode = firstDisc.key;
  } else if (parsed.bareUrls.length > 0 || looksLikeBareDomain(query)) {
    mode = 'site';
  } else if (looksLikeMastodonHandle(query)) {
    mode = 'mastodon';
  }

  // 1) Platform adapters & Site/URL sniffers
  const platformPromises: Promise<DiscoveryCandidate[]>[] = [];
  const seenPlatformRequests = new Set<string>();

  for (const filter of parsed.discoveryFilters) {
    if (filter.negated) continue;
    if (platformKeys.has(filter.key)) {
      // Combine filter value + trailing freeText if user typed e.g. `podcast:design matters` or `news:repair cafe`
      const combinedVal =
        filter.key === 'podcast' || filter.key === 'news' || filter.key === 'arxiv' || filter.key === 'web'
          ? [filter.value, parsed.freeText].filter(Boolean).join(' ').trim()
          : filter.value;
      if (combinedVal) {
        const reqKey = `${filter.key}:${combinedVal.toLowerCase()}`;
        if (!seenPlatformRequests.has(reqKey)) {
          seenPlatformRequests.add(reqKey);
          platformPromises.push(resolvePlatformFeed(filter.key, combinedVal));
        }
      }
    } else if ((filter.key === 'site' || filter.key === 'url') && filter.value) {
      const reqKey = `site:${filter.value.toLowerCase()}`;
      if (!seenPlatformRequests.has(reqKey)) {
        seenPlatformRequests.add(reqKey);
        platformPromises.push(sniffSiteFeeds(filter.value));
      }
    }
  }

  if (parsed.discoveryFilters.length === 0) {
    if (looksLikeMastodonHandle(query)) {
      platformPromises.push(resolvePlatformFeed('mastodon', query));
    } else if (parsed.bareUrls.length > 0) {
      for (const u of parsed.bareUrls.slice(0, 2)) {
        platformPromises.push(sniffSiteFeeds(u));
      }
    } else if (looksLikeBareDomain(query)) {
      platformPromises.push(sniffSiteFeeds(query));
    }
  }

  if (platformPromises.length > 0) {
    const resolvedSets = await Promise.allSettled(platformPromises);
    for (const r of resolvedSets) {
      if (r.status === 'fulfilled') {
        for (const item of r.value) {
          const subState = matchUserSub(subLookup, item.feedUrl, item.siteUrl, null);
          platformResults.push({ ...item, ...subState });
        }
      }
    }
  }

  // 2) Community feeds: readby:<username>, nearby:<feed>, and local instance search
  const readbyFilters = parsed.discoveryFilters.filter(f => f.key === 'readby' && !f.negated && f.value);
  const nearbyFilters = parsed.discoveryFilters.filter(f => f.key === 'nearby' && !f.negated && f.value);
  const findFilters = parsed.discoveryFilters.filter(f => f.key === 'find' && !f.negated);
  const topicFilters = parsed.discoveryFilters.filter(f => f.key === 'topic' && !f.negated && f.value);
  const citedFilters = parsed.discoveryFilters.filter(f => f.key === 'cited' && !f.negated);

  const searchPhrase = [
    ...findFilters.map(f => f.value),
    ...topicFilters.map(f => f.value),
    ...nearbyFilters.map(f => f.value),
    parsed.freeText,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  // 2a) readby:<username>
  if (readbyFilters.length > 0) {
    for (const rf of readbyFilters) {
      const target = rf.value.replace(/^@/, '').trim();
      const member = await prisma.user.findFirst({
        where: {
          id: { notIn: excluded },
          suspended: false,
          OR: [
            { username: { equals: target } },
            { username: { contains: target } },
            { displayName: { contains: target } },
          ],
        },
        select: { id: true, username: true, displayName: true, avatar: true },
      });
      if (member) {
        const subs = await prisma.subscription.findMany({
          where: { userId: member.id },
          include: {
            feed: {
              include: {
                _count: { select: { subscriptions: true } },
                subscriptions: {
                  where: { userId: { notIn: excluded } },
                  include: {
                    user: { select: { id: true, username: true, displayName: true, avatar: true } },
                  },
                  take: 8,
                },
              },
            },
          },
          take: 40,
        });
        const cadenceMap = await getFeedCadenceMap(subs.map(s => s.feed.id));
        for (const s of subs) {
          const cad = cadenceMap.get(s.feed.id);
          const subState = matchUserSub(subLookup, s.feed.url, s.feed.siteUrl, s.feed.id);
          communityFeeds.push({
            id: `community:${s.feed.id}`,
            title: s.feed.title,
            url: s.feed.url,
            feedUrl: s.feed.url,
            siteUrl: s.feed.siteUrl,
            description: s.feed.description,
            imageUrl: s.feed.imageUrl,
            source: 'person',
            cadenceLabel: cad?.cadenceLabel ?? null,
            lastPostAt: cad?.lastPostAt ? cad.lastPostAt.toISOString() : null,
            subscriberCount: s.feed._count.subscriptions,
            subscribers: s.feed.subscriptions.map(sub => sub.user),
            note: `Read by ${member.displayName || '@' + member.username}`,
            verified: true,
            ...subState,
          });
        }
      }
    }
  }

  // 2b) nearby:<feed-or-topic> -> co-subscribed feeds on this instance
  if (nearbyFilters.length > 0) {
    const seedTerm = nearbyFilters.map(f => f.value).join(' ').trim();
    const seedFeeds = await prisma.feed.findMany({
      where: {
        AND: [
          NOT_CLIP_FEED,
          { OR: [{ title: { contains: seedTerm } }, { siteUrl: { contains: seedTerm } }] },
        ],
      },
      select: { id: true },
      take: 5,
    });
    const seedIds = seedFeeds.map(f => f.id);
    if (seedIds.length > 0) {
      const peerSubs = await prisma.subscription.findMany({
        where: { feedId: { in: seedIds }, userId: { notIn: excluded } },
        select: { userId: true },
      });
      const peerUserIds = [...new Set(peerSubs.map(s => s.userId))];
      if (peerUserIds.length > 0) {
        const nearbyFeeds = await prisma.feed.findMany({
          where: {
            id: { notIn: seedIds },
            subscriptions: { some: { userId: { in: peerUserIds } } },
          },
          include: {
            _count: { select: { subscriptions: true } },
            subscriptions: {
              where: { userId: { notIn: excluded } },
              include: { user: { select: { id: true, username: true, displayName: true, avatar: true } } },
              take: 8,
            },
          },
          take: 12,
        });
        const cadenceMap = await getFeedCadenceMap(nearbyFeeds.map(f => f.id));
        for (const f of nearbyFeeds) {
          const cad = cadenceMap.get(f.id);
          const subState = matchUserSub(subLookup, f.url, f.siteUrl, f.id);
          communityFeeds.push({
            id: `community:${f.id}`,
            title: f.title,
            url: f.url,
            feedUrl: f.url,
            siteUrl: f.siteUrl,
            description: f.description,
            imageUrl: f.imageUrl,
            source: 'community',
            cadenceLabel: cad?.cadenceLabel ?? null,
            lastPostAt: cad?.lastPostAt ? cad.lastPostAt.toISOString() : null,
            subscriberCount: f._count.subscriptions,
            subscribers: f.subscriptions.map(sub => sub.user),
            note: `Co-read alongside ${seedTerm}`,
            verified: true,
            ...subState,
          });
        }
      }
    }
  }

  // 2c) Local instance feeds matching searchPhrase (when not strictly readby-only or platform-only)
  if (searchPhrase && readbyFilters.length === 0) {
    const localMatches = await prisma.feed.findMany({
      where: {
        AND: [
          NOT_CLIP_FEED,
          {
            OR: [
              { title: { contains: searchPhrase } },
              { description: { contains: searchPhrase } },
              { siteUrl: { contains: searchPhrase } },
            ],
          },
        ],
      },
      include: {
        _count: { select: { subscriptions: true } },
        subscriptions: {
          where: { userId: { notIn: excluded } },
          include: { user: { select: { id: true, username: true, displayName: true, avatar: true } } },
          take: 8,
        },
      },
      take: 12,
    });
    const cadenceMap = await getFeedCadenceMap(localMatches.map(f => f.id));
    const seenLocal = new Set(communityFeeds.map(c => c.id));
    for (const f of localMatches) {
      const id = `community:${f.id}`;
      if (seenLocal.has(id)) continue;
      seenLocal.add(id);
      const cad = cadenceMap.get(f.id);
      const subState = matchUserSub(subLookup, f.url, f.siteUrl, f.id);
      communityFeeds.push({
        id,
        title: f.title,
        url: f.url,
        feedUrl: f.url,
        siteUrl: f.siteUrl,
        description: f.description,
        imageUrl: f.imageUrl,
        source: 'community',
        cadenceLabel: cad?.cadenceLabel ?? null,
        lastPostAt: cad?.lastPostAt ? cad.lastPostAt.toISOString() : null,
        subscriberCount: f._count.subscriptions,
        subscribers: f.subscriptions.map(sub => sub.user),
        verified: true,
        ...subState,
      });
    }
  }

  // 3) Community Footnotes (cited: or general find/topic discovery)
  const shouldLoadFootnotes =
    citedFilters.length > 0 ||
    findFilters.length > 0 ||
    topicFilters.length > 0 ||
    nearbyFilters.length > 0 ||
    (parsed.discoveryFilters.length === 0 && Boolean(parsed.freeText));

  if (shouldLoadFootnotes) {
    const allFootnotes = await extractCommunityFootnotes(userId);
    if (citedFilters.length > 0) {
      const citedTerm = citedFilters.map(f => f.value).filter(Boolean).join(' ').trim().toLowerCase();
      if (!citedTerm || citedTerm === '*' || citedTerm === 'all') {
        footnotes = allFootnotes;
      } else {
        footnotes = allFootnotes.filter(fn => {
          const hitText =
            fn.title.toLowerCase().includes(citedTerm) ||
            fn.url.toLowerCase().includes(citedTerm) ||
            (fn.description || '').toLowerCase().includes(citedTerm);
          const hitPerson = fn.citedBy.some(
            c =>
              c.username.toLowerCase().includes(citedTerm) ||
              (c.displayName || '').toLowerCase().includes(citedTerm)
          );
          return hitText || hitPerson;
        });
      }
    } else if (searchPhrase) {
      const lower = searchPhrase.toLowerCase();
      footnotes = allFootnotes.filter(
        fn =>
          fn.title.toLowerCase().includes(lower) ||
          fn.url.toLowerCase().includes(lower) ||
          (fn.description || '').toLowerCase().includes(lower) ||
          fn.citedBy.some(c => c.username.toLowerCase().includes(lower))
      );
    } else {
      footnotes = allFootnotes.slice(0, 8);
    }
  }

  // 4) Offline Indie Directory
  const hasExplicitPlatformOnly =
    platformResults.length > 0 &&
    findFilters.length === 0 &&
    topicFilters.length === 0 &&
    nearbyFilters.length === 0 &&
    citedFilters.length === 0;

  if (!hasExplicitPlatformOnly && readbyFilters.length === 0 && citedFilters.length === 0) {
    const explicitTopic = topicFilters[0]?.value;
    const dirQuery = [
      ...findFilters.map(f => f.value),
      ...nearbyFilters.map(f => f.value),
      parsed.freeText,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    if (dirQuery || explicitTopic || findFilters.length > 0) {
      const matches = searchIndieDirectory(dirQuery, explicitTopic, 20);
      for (const entry of matches) {
        const subState = matchUserSub(subLookup, entry.url, entry.siteUrl, null);
        directoryResults.push({
          id: `directory:${normalizeFeedUrlKey(entry.url)}`,
          title: entry.title,
          url: entry.url,
          feedUrl: entry.url,
          siteUrl: entry.siteUrl,
          description: entry.description,
          imageUrl: null,
          source: 'directory',
          topics: entry.topics,
          cadenceLabel: entry.cadenceLabel,
          lastPostAt: null,
          verified: true,
          ...subState,
        });
      }
    }
  } else if (nearbyFilters.length > 0) {
    // Also enrich nearby with directory items sharing topics of matched directory entry
    const seedTerm = nearbyFilters[0].value;
    const seedDir = searchIndieDirectory(seedTerm, undefined, 1)[0];
    if (seedDir) {
      const related = indieDirectory
        .filter(e => e.url !== seedDir.url && e.topics.some(t => seedDir.topics.includes(t)))
        .slice(0, 10);
      for (const entry of related) {
        const subState = matchUserSub(subLookup, entry.url, entry.siteUrl, null);
        directoryResults.push({
          id: `directory:${normalizeFeedUrlKey(entry.url)}`,
          title: entry.title,
          url: entry.url,
          feedUrl: entry.url,
          siteUrl: entry.siteUrl,
          description: entry.description,
          imageUrl: null,
          source: 'directory',
          topics: entry.topics,
          cadenceLabel: entry.cadenceLabel,
          lastPostAt: null,
          note: `Similar topics to ${seedDir.title}`,
          verified: true,
          ...subState,
        });
      }
    }
  }

  // 5) Merge into deduplicated ranked `candidates` list
  const candidates: DiscoveryCandidate[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (cand: DiscoveryCandidate) => {
    const key =
      normalizeFeedUrlKey(cand.feedUrl) ||
      normalizeHost(cand.siteUrl || cand.url) ||
      cand.id;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    candidates.push(cand);
  };

  for (const c of platformResults) pushUnique(c);
  for (const c of communityFeeds) pushUnique(c);
  for (const fn of footnotes) pushUnique(footnoteToCandidate(fn, subLookup));
  for (const c of directoryResults) pushUnique(c);

  return {
    query,
    mode,
    candidates,
    footnotes,
    communityFeeds,
    platformResults,
    directoryResults,
  };
}
