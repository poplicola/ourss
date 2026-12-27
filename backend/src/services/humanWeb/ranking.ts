import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { safeFetch } from '../../utils/safeFetch';
import {
  extractCommunityFootnotes,
  stripHtmlToText,
} from '../discoveryService';
import {
  getSmallWebDomainCount,
  lookupSmallWebDomains,
  normalizeSmallWebDomain,
} from '../smallwebService';
import {
  getBlogrollEdgeCount,
  lookupNeighborhoodVouchers,
} from '../blogrollService';
import {
  HumanWebArticle,
  HumanWebSourceStatus,
  META_DESC_CACHE_MAX_ENTRIES,
  META_DESC_CACHE_TTL_MS,
  META_DESC_MAX_BYTES,
  META_DESC_TIMEOUT_MS,
  OpenWebSearchResponse,
  OpenWebSource,
  ProvenanceBadge,
  ProvenanceEnrichmentContext,
  QUERY_STOP_WORDS,
  RawOpenWebCandidate,
  USER_AGENT,
  getCached,
  metaDescCache,
  setCached,
} from './types';
import {
  canonicalizeArticleUrl,
  decodeHtmlEntities,
  extractAttr,
  findExactDirectoryEntry,
  formatBlogrollVoucherLabel,
  isSlopUrl,
  sortAndDedupeBadges,
  stableArticleId,
} from './urlUtils';
import {
  fetchArenaCandidates,
  fetchHnCandidates,
  fetchLocalNeighborhoodCandidates,
  fetchLocalSmallWebCandidates,
  fetchMarginaliaCandidates,
  fetchScholarCandidates,
} from './sources';

// ── Deterministic Provenance Merging & Ranking (ZERO AI) ─────────────────────

/**
 * Pure deterministic provenance merger & ranker returning both the sliced page
 * and the honest `totalAvailable` count before applying `limit`.
 */
export function mergeAndRankHumanWebArticlesWithMeta(
  candidates: RawOpenWebCandidate[],
  ctx: ProvenanceEnrichmentContext,
  limit = 20
): { articles: HumanWebArticle[]; allRanked: HumanWebArticle[]; totalAvailable: number } {
  const byCanonicalUrl = new Map<
    string,
    {
      item: HumanWebArticle;
      sourceKinds: Set<string>;
      isDomainCard: boolean;
      scholarCitations?: number;
    }
  >();

  // 1) Deduplicate by canonical URL & filter slop
  for (const raw of candidates) {
    if (!raw.url || isSlopUrl(raw.url)) continue;
    const domain = normalizeSmallWebDomain(raw.domain || raw.url);
    if (!domain) continue;

    const canonicalKey = canonicalizeArticleUrl(raw.url);
    const existing = byCanonicalUrl.get(canonicalKey);

    if (!existing) {
      const isCard = Boolean(raw.isDomainCard);
      byCanonicalUrl.set(canonicalKey, {
        item: {
          id: stableArticleId(canonicalKey),
          url: raw.url,
          domain,
          title: raw.title || domain,
          excerpt: raw.excerpt ?? null,
          author: raw.author,
          siteName: isCard ? '' : raw.siteName || domain,
          siteUrl: raw.siteUrl || `https://${domain}/`,
          feedUrl: raw.feedUrl ?? null,
          isSubscribed: false,
          publishedAt: raw.publishedAt,
          source: raw.source,
          badges: [...raw.badges],
          vouchedByFeeds: raw.vouchedByFeeds ? [...raw.vouchedByFeeds] : undefined,
          vouchedByMembers: raw.vouchedByMembers ? [...raw.vouchedByMembers] : undefined,
          discussionUrl: raw.discussionUrl ?? null,
          isDomainCard: isCard,
        },
        sourceKinds: new Set([raw.source]),
        isDomainCard: isCard,
        scholarCitations: raw.scholarCitations,
      });
    } else {
      existing.sourceKinds.add(raw.source);
      existing.item.badges.push(...raw.badges);
      if (raw.scholarCitations !== undefined) {
        existing.scholarCitations = Math.max(existing.scholarCitations ?? 0, raw.scholarCitations);
      }
      if (!raw.isDomainCard) {
        existing.isDomainCard = false;
        existing.item.isDomainCard = false;
        if (!existing.item.siteName) {
          existing.item.siteName = raw.siteName || domain;
        }
        // Prefer richer article source & title over bare domain card
        if (
          existing.item.source === 'smallweb' ||
          existing.item.source === 'blogroll'
        ) {
          existing.item.source = raw.source;
        }
        if (raw.title && raw.title.length > existing.item.title.length) {
          existing.item.title = raw.title;
        }
      }
      if (!existing.item.excerpt && raw.excerpt) existing.item.excerpt = raw.excerpt;
      if (!existing.item.author && raw.author) existing.item.author = raw.author;
      if (!existing.item.feedUrl && raw.feedUrl) existing.item.feedUrl = raw.feedUrl;
      if (!existing.item.publishedAt && raw.publishedAt) existing.item.publishedAt = raw.publishedAt;
      if (!existing.item.discussionUrl && raw.discussionUrl) {
        existing.item.discussionUrl = raw.discussionUrl;
      }
      if (raw.vouchedByFeeds?.length) {
        existing.item.vouchedByFeeds = Array.from(
          new Set([...(existing.item.vouchedByFeeds || []), ...raw.vouchedByFeeds])
        ).sort((a, b) => a.localeCompare(b));
      }
      if (raw.vouchedByMembers?.length) {
        existing.item.vouchedByMembers = Array.from(
          new Set([...(existing.item.vouchedByMembers || []), ...raw.vouchedByMembers])
        ).sort((a, b) => a.localeCompare(b));
      }
    }
  }

  // 2) Collapse bare domain root cards if a full article URL from the exact same domain exists
  const richDomains = new Set<string>();
  for (const entry of byCanonicalUrl.values()) {
    if (!entry.isDomainCard) richDomains.add(entry.item.domain);
  }

  const domainCardExtras = new Map<string, HumanWebArticle>();
  for (const [key, entry] of Array.from(byCanonicalUrl.entries())) {
    if (entry.isDomainCard && richDomains.has(entry.item.domain)) {
      domainCardExtras.set(entry.item.domain, entry.item);
      byCanonicalUrl.delete(key);
    }
  }

  // 3) Enrich every surviving item with deterministic provenance receipts
  const queryLower = ctx.query.trim().toLowerCase();
  const queryTokens = queryLower.split(/\s+/).filter(Boolean);

  const realScored: Array<{ article: HumanWebArticle; score: number }> = [];
  const domainCardScored: Array<{ article: HumanWebArticle; score: number }> = [];
  const lowCitationPreprintScored: Array<{ article: HumanWebArticle; score: number }> = [];

  for (const entry of byCanonicalUrl.values()) {
    const { item, sourceKinds } = entry;
    item.isDomainCard = entry.isDomainCard;
    const collapsedCard = domainCardExtras.get(item.domain);
    if (collapsedCard) {
      item.badges.push(...collapsedCard.badges);
      if (!item.feedUrl && collapsedCard.feedUrl) item.feedUrl = collapsedCard.feedUrl;
      if (collapsedCard.vouchedByFeeds?.length) {
        item.vouchedByFeeds = Array.from(
          new Set([...(item.vouchedByFeeds || []), ...collapsedCard.vouchedByFeeds])
        ).sort((a, b) => a.localeCompare(b));
      }
      if (collapsedCard.vouchedByMembers?.length) {
        item.vouchedByMembers = Array.from(
          new Set([...(item.vouchedByMembers || []), ...collapsedCard.vouchedByMembers])
        ).sort((a, b) => a.localeCompare(b));
      }
    }

    const dirEntry = findExactDirectoryEntry(item.domain);
    const swEntry = ctx.smallwebByDomain.get(item.domain);
    const vouchers = ctx.vouchersByDomain.get(item.domain) || item.vouchedByFeeds || [];
    const memberInfo = ctx.memberCitersByDomain.get(item.domain);

    if (swEntry) {
      item.badges.push({ kind: 'smallweb', label: 'Kagi Small Web' });
      if (!item.feedUrl && swEntry.feedUrl) item.feedUrl = swEntry.feedUrl;
      if (!entry.isDomainCard && swEntry.title && item.siteName === item.domain) {
        item.siteName = swEntry.title;
      }
    }

    if (dirEntry) {
      if (!item.feedUrl && dirEntry.url) item.feedUrl = dirEntry.url;
      if (!entry.isDomainCard && item.siteName === item.domain) {
        item.siteName = dirEntry.title;
      }
    }

    if (entry.isDomainCard) {
      // Bare domain cards must never repeat domain as both siteName and title
      item.siteName = '';
      if (!item.title) item.title = item.domain;
    }

    if (vouchers.length > 0) {
      const mergedVouchers = Array.from(
        new Set([...(item.vouchedByFeeds || []), ...vouchers])
      ).sort((a, b) => a.localeCompare(b));
      item.vouchedByFeeds = mergedVouchers;
      item.badges = item.badges.filter(b => b.kind !== 'blogroll');
      item.badges.push({
        kind: 'blogroll',
        label: formatBlogrollVoucherLabel(mergedVouchers),
        detail: mergedVouchers.join(', '),
      });
    }

    if (memberInfo && memberInfo.members.length > 0) {
      const mergedMembers = Array.from(
        new Set([...(item.vouchedByMembers || []), ...memberInfo.members])
      ).sort((a, b) => a.localeCompare(b));
      item.vouchedByMembers = mergedMembers;
      const memberLabel = mergedMembers
        .slice(0, 2)
        .map(u => `@${u}`)
        .join(', ');
      item.badges.push({
        kind: 'footnote',
        label: `Cited by ${memberLabel}`,
        detail: `${memberInfo.citedCount} ${memberInfo.citedCount === 1 ? 'citation' : 'citations'}`,
      });
    }

    if (item.feedUrl) {
      item.badges.push({ kind: 'rss', label: 'RSS available' });
    }

    const feedUrlKey = item.feedUrl ? canonicalizeArticleUrl(item.feedUrl) : null;
    item.isSubscribed =
      ctx.subscribedDomains.has(item.domain) ||
      Boolean(feedUrlKey && ctx.subscribedFeedUrlKeys.has(feedUrlKey));

    item.badges = sortAndDedupeBadges(item.badges);

    // Deterministic provenance + relevance score
    let score = 0;
    const badgeKinds = new Set(item.badges.map(b => b.kind));
    if (badgeKinds.has('smallweb')) score += 40;
    if (badgeKinds.has('blogroll')) {
      score += 55 + Math.min(30, (item.vouchedByFeeds?.length || 1) * 10);
    }
    if (badgeKinds.has('footnote')) {
      score += 35 + Math.min(20, (item.vouchedByMembers?.length || 1) * 8);
    }
    if (badgeKinds.has('marginalia')) score += 15;
    if (badgeKinds.has('arena')) score += 14;
    if (badgeKinds.has('hn')) score += 12;
    if (badgeKinds.has('scholar')) score += 12;
    if (badgeKinds.has('rss')) score += 8;

    // Detect uncorroborated low-citation OpenAlex preprints (<5 citations, no human-web vouch)
    let scholarCitationCount = entry.scholarCitations;
    if (scholarCitationCount === undefined && badgeKinds.has('scholar')) {
      const scholarBadge = item.badges.find(b => b.kind === 'scholar');
      const citeMatch = scholarBadge?.label ? /(\d+)\s+citations?/i.exec(scholarBadge.label) : null;
      scholarCitationCount = citeMatch ? Number(citeMatch[1]) : 0;
    }
    const hasHumanWebVouch =
      badgeKinds.has('smallweb') ||
      badgeKinds.has('blogroll') ||
      badgeKinds.has('footnote') ||
      badgeKinds.has('hn') ||
      badgeKinds.has('marginalia') ||
      badgeKinds.has('arena');
    const isLowCitationPreprint =
      badgeKinds.has('scholar') &&
      !hasHumanWebVouch &&
      (scholarCitationCount ?? 0) < 5;
    if (isLowCitationPreprint) {
      score -= 25;
    }

    // Multi-source corroboration bonus across distinct open-web indexes
    const remoteSourceCount = ['marginalia', 'arena', 'hn', 'scholar'].filter(k =>
      badgeKinds.has(k as ProvenanceBadge['kind'])
    ).length;
    if (remoteSourceCount > 1) {
      score += (remoteSourceCount - 1) * 25;
    } else if (sourceKinds.size > 1) {
      score += (sourceKinds.size - 1) * 10;
    }

    // Meaningful deterministic boost for real author-written excerpts over bare metadata stubs
    if (item.excerpt && item.excerpt.trim().length >= 25) {
      score += 28;
    }

    // Transparent lexical match score
    if (queryTokens.length > 0) {
      const titleLower = item.title.toLowerCase();
      const excerptLower = (item.excerpt || '').toLowerCase();
      const domainLower = item.domain.toLowerCase();
      if (titleLower.includes(queryLower)) score += 16;
      for (const tok of queryTokens) {
        if (titleLower.includes(tok)) score += 6;
        if (domainLower.includes(tok)) score += 4;
        if (excerptLower.includes(tok)) score += 3;
      }
    }

    if (entry.isDomainCard) {
      domainCardScored.push({ article: item, score });
    } else if (isLowCitationPreprint) {
      lowCitationPreprintScored.push({ article: item, score });
    } else {
      realScored.push({ article: item, score });
    }
  }

  const compareScored = (
    a: { article: HumanWebArticle; score: number },
    b: { article: HumanWebArticle; score: number }
  ) => {
    if (b.score !== a.score) return b.score - a.score;
    const aTime = a.article.publishedAt ? new Date(a.article.publishedAt).getTime() : 0;
    const bTime = b.article.publishedAt ? new Date(b.article.publishedAt).getTime() : 0;
    if (bTime !== aTime) return bTime - aTime;
    return (
      a.article.title.localeCompare(b.article.title) ||
      a.article.url.localeCompare(b.article.url)
    );
  };

  realScored.sort(compareScored);
  domainCardScored.sort(compareScored);
  lowCitationPreprintScored.sort(compareScored);

  // Strict 3-tier human-web ordering:
  // 1) Real human-web essays (HN, Marginalia, Are.na, Kagi Small Web Atom, well-cited OpenAlex >= 5 citations)
  // 2) Human-vouched 2-Hop Graph & Kagi Small Web directory sites (capped <= 3 when Tier 1 exists, <= 6 otherwise)
  // 3) Uncorroborated 0–4 citation OpenAlex preprints (never hijack #1 ahead of human-vouched results)
  const maxDomainCards = realScored.length > 0 ? 3 : 6;
  const allRanked = [
    ...realScored,
    ...domainCardScored.slice(0, maxDomainCards),
    ...lowCitationPreprintScored,
  ].map(s => s.article);

  return {
    articles: allRanked.slice(0, Math.max(1, Math.min(50, limit))),
    allRanked,
    totalAvailable: allRanked.length,
  };
}

export function mergeAndRankHumanWebArticles(
  candidates: RawOpenWebCandidate[],
  ctx: ProvenanceEnrichmentContext,
  limit = 20
): HumanWebArticle[] {
  return mergeAndRankHumanWebArticlesWithMeta(candidates, ctx, limit).articles;
}

/**
 * Pure deterministic `<meta name="description">` / `og:description` / `twitter:description`
 * extractor for the top 32 KB of HTML (zero AI — author-written descriptions only).
 */
export function extractMetaDescriptionFromHtml(htmlChunk: string): string | null {
  if (!htmlChunk) return null;
  const found = new Map<string, string>();
  const metaRe = /<meta\b[^>]{1,2048}>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(htmlChunk)) !== null) {
    const tag = m[0];
    const key = (extractAttr(tag, 'name') || extractAttr(tag, 'property') || '').toLowerCase();
    if (key !== 'description' && key !== 'og:description' && key !== 'twitter:description') {
      continue;
    }
    const content = extractAttr(tag, 'content');
    if (content && !found.has(key)) {
      found.set(key, content);
    }
  }

  const raw =
    found.get('description') ||
    found.get('og:description') ||
    found.get('twitter:description') ||
    '';
  if (!raw) return null;

  const clean = decodeHtmlEntities(stripHtmlToText(raw)).replace(/\s+/g, ' ').trim();
  if (clean.length < 20) return null;
  if (clean.length <= 220) return clean;
  const cut = clean.slice(0, 219);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/**
 * Lightweight author-written `<meta description>` fetcher via `safeFetch`
 * (1.8s timeout, first 32 KB only, 1h in-memory cache, skipped in NODE_ENV=test).
 */
export async function fetchMetaDescription(rawUrl: string): Promise<string | null> {
  const key = canonicalizeArticleUrl(rawUrl);
  const cached = getCached(metaDescCache, key);
  if (cached !== undefined) return cached;

  try {
    const response = await safeFetch(rawUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      },
      timeoutMs: META_DESC_TIMEOUT_MS,
      maxBytes: META_DESC_MAX_BYTES,
      truncateAtMaxBytes: true,
    });

    if (!response.ok) {
      setCached(metaDescCache, key, null, META_DESC_CACHE_TTL_MS, META_DESC_CACHE_MAX_ENTRIES);
      return null;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (
      contentType &&
      !contentType.includes('text/html') &&
      !contentType.includes('application/xhtml+xml')
    ) {
      setCached(metaDescCache, key, null, META_DESC_CACHE_TTL_MS, META_DESC_CACHE_MAX_ENTRIES);
      return null;
    }

    const chunk = await response.text();
    const desc = extractMetaDescriptionFromHtml(chunk);
    setCached(metaDescCache, key, desc, META_DESC_CACHE_TTL_MS, META_DESC_CACHE_MAX_ENTRIES);
    return desc;
  } catch {
    setCached(metaDescCache, key, null, 5 * 60 * 1000, META_DESC_CACHE_MAX_ENTRIES);
    return null;
  }
}

/**
 * Unified Zero-AI Open Human Web search across Marginalia, Are.na, HN, OpenAlex,
 * Kagi Small Web, and the user's 2-hop blogroll/footnote neighborhood.
 */
export async function searchOpenWeb(
  userId: string,
  options: { query: string; source?: OpenWebSource; limit?: number }
): Promise<OpenWebSearchResponse> {
  const query = (options.query || '').trim();
  const source: OpenWebSource = options.source || 'all';
  const limit = Math.max(1, Math.min(50, options.limit ?? 20));

  const sourcesToRun: Array<Exclude<OpenWebSource, 'all'>> =
    source === 'all'
      ? ['marginalia', 'arena', 'hn', 'scholar', 'smallweb', 'neighborhood']
      : [source];

  const SOURCE_LABELS: Record<Exclude<OpenWebSource, 'all'>, string> = {
    marginalia: 'Marginalia',
    arena: 'Are.na',
    hn: 'Discussions',
    scholar: 'OpenAlex',
    smallweb: 'Kagi Small Web',
    neighborhood: '2-Hop Graph',
  };

  const tasks: Array<{
    name: Exclude<OpenWebSource, 'all'>;
    label: string;
    promise: Promise<RawOpenWebCandidate[]>;
  }> = [];
  for (const s of sourcesToRun) {
    switch (s) {
      case 'marginalia':
        if (query) tasks.push({ name: 'marginalia', label: SOURCE_LABELS.marginalia, promise: fetchMarginaliaCandidates(query) });
        break;
      case 'arena':
        if (query) tasks.push({ name: 'arena', label: SOURCE_LABELS.arena, promise: fetchArenaCandidates(query) });
        break;
      case 'hn':
        if (query) tasks.push({ name: 'hn', label: SOURCE_LABELS.hn, promise: fetchHnCandidates(query) });
        break;
      case 'scholar':
        if (query) tasks.push({ name: 'scholar', label: SOURCE_LABELS.scholar, promise: fetchScholarCandidates(query) });
        break;
      case 'smallweb':
        tasks.push({ name: 'smallweb', label: SOURCE_LABELS.smallweb, promise: fetchLocalSmallWebCandidates(query) });
        break;
      case 'neighborhood':
        tasks.push({
          name: 'neighborhood',
          label: SOURCE_LABELS.neighborhood,
          promise: fetchLocalNeighborhoodCandidates(userId, query),
        });
        break;
    }
  }

  const [settled, userSubs, smallWebDomainCount, blogrollEdgeCount, communityFootnotes] =
    await Promise.all([
      Promise.allSettled(tasks.map(t => t.promise)),
      prisma.subscription.findMany({
        where: { userId },
        include: { feed: { select: { id: true, url: true, siteUrl: true } } },
      }),
      getSmallWebDomainCount(),
      getBlogrollEdgeCount(),
      extractCommunityFootnotes(userId).catch(() => []),
    ]);

  const rawCandidates: RawOpenWebCandidate[] = [];
  const taskOutcomes: Array<{
    name: Exclude<OpenWebSource, 'all'>;
    label: string;
    unavailableReason?: string;
  }> = [];

  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    const outcome = settled[i];
    if (outcome.status === 'fulfilled') {
      let items = outcome.value;
      // For multi-keyword Lens Scout queries (3+ words) in 'all' mode, if HN returns 0 hits,
      // broaden once to the primary keyword (>= 4 chars) so discussions still surface cleanly.
      if (
        task.name === 'hn' &&
        source === 'all' &&
        items.length === 0 &&
        env.NODE_ENV !== 'test'
      ) {
        const words = query
          .split(/\s+/)
          .map(w => w.replace(/[^\p{L}\p{N}-]+/gu, ''))
          .filter(Boolean);
        if (words.length >= 3) {
          const primaryKeyword = words.find(
            w => w.length >= 4 && !QUERY_STOP_WORDS.has(w.toLowerCase())
          );
          if (primaryKeyword) {
            const broadened = await fetchHnCandidates(primaryKeyword).catch(() => []);
            if (broadened.length > 0) items = broadened;
          }
        }
      }
      rawCandidates.push(...items);
      taskOutcomes.push({ name: task.name, label: task.label });
    } else {
      const reason =
        outcome.reason instanceof Error && outcome.reason.message
          ? outcome.reason.message
          : 'Upstream unavailable';
      taskOutcomes.push({ name: task.name, label: task.label, unavailableReason: reason });
    }
  }

  const uniqueDomains = Array.from(
    new Set(
      rawCandidates
        .map(c => normalizeSmallWebDomain(c.domain || c.url))
        .filter((d): d is string => Boolean(d))
    )
  );

  const subscribedFeedIds = userSubs.map(s => s.feedId);
  const subscribedDomains = new Set<string>();
  const subscribedFeedUrlKeys = new Set<string>();
  for (const sub of userSubs) {
    const fk = canonicalizeArticleUrl(sub.feed.url);
    if (fk) subscribedFeedUrlKeys.add(fk);
    const sh = normalizeSmallWebDomain(sub.feed.siteUrl);
    if (sh) subscribedDomains.add(sh);
    const fh = normalizeSmallWebDomain(sub.feed.url);
    if (fh) subscribedDomains.add(fh);
  }

  const [smallwebByDomain, vouchersByDomain] = await Promise.all([
    lookupSmallWebDomains(uniqueDomains),
    lookupNeighborhoodVouchers(uniqueDomains, subscribedFeedIds),
  ]);

  const memberCitersByDomain = new Map<string, { members: string[]; citedCount: number }>();
  for (const fn of communityFootnotes) {
    const memberNames = fn.citedBy
      .filter(c => !c.userId.startsWith('feed:'))
      .map(c => c.username);
    if (memberNames.length === 0) continue;
    const d = normalizeSmallWebDomain(fn.siteUrl || fn.url);
    if (d) {
      memberCitersByDomain.set(d, { members: memberNames, citedCount: fn.citedCount });
    }
  }

  const enrichmentCtx: ProvenanceEnrichmentContext = {
    query,
    smallwebByDomain,
    vouchersByDomain,
    memberCitersByDomain,
    subscribedDomains,
    subscribedFeedUrlKeys,
  };

  let { articles, allRanked, totalAvailable } = mergeAndRankHumanWebArticlesWithMeta(
    rawCandidates,
    enrichmentCtx,
    limit
  );

  // Enrich up to the top 6 excerptless real articles with their author's own <meta description>
  // and re-rank so articles with real author descriptions consistently lead above bare stubs.
  if (env.NODE_ENV !== 'test') {
    const excerptTargets = allRanked
      .filter(a => !a.isDomainCard && !a.excerpt)
      .slice(0, 6);
    if (excerptTargets.length > 0) {
      const descResults = await Promise.allSettled(
        excerptTargets.map(a => fetchMetaDescription(a.url))
      );
      const descByCanonicalUrl = new Map<string, string>();
      for (let i = 0; i < excerptTargets.length; i++) {
        const res = descResults[i];
        if (res.status === 'fulfilled' && res.value) {
          descByCanonicalUrl.set(canonicalizeArticleUrl(excerptTargets[i].url), res.value);
        }
      }
      if (descByCanonicalUrl.size > 0) {
        for (const cand of rawCandidates) {
          if (!cand.excerpt) {
            const desc = descByCanonicalUrl.get(canonicalizeArticleUrl(cand.url));
            if (desc) cand.excerpt = desc;
          }
        }
        ({ articles, allRanked, totalAvailable } = mergeAndRankHumanWebArticlesWithMeta(
          rawCandidates,
          enrichmentCtx,
          limit
        ));
      }
    }
  }

  // Compute every source's count directly from the post-dedupe, post-filter `allRanked` union
  // so `totalAvailable >= max(sourcesChecked.count)` is mathematically guaranteed and identical
  // between Switchboard (`limit=6`) and Discover (`limit=20/30`).
  const countInRanked = (src: Exclude<OpenWebSource, 'all'>): number => {
    switch (src) {
      case 'smallweb':
        return allRanked.filter(
          a => a.source === 'smallweb' || a.badges.some(b => b.kind === 'smallweb')
        ).length;
      case 'neighborhood':
        return allRanked.filter(
          a =>
            a.source === 'blogroll' ||
            a.badges.some(b => b.kind === 'blogroll' || b.kind === 'footnote')
        ).length;
      case 'hn':
        return allRanked.filter(a => a.source === 'hn' || a.badges.some(b => b.kind === 'hn'))
          .length;
      case 'scholar':
        return allRanked.filter(
          a => a.source === 'scholar' || a.badges.some(b => b.kind === 'scholar')
        ).length;
      case 'marginalia':
        return allRanked.filter(
          a => a.source === 'marginalia' || a.badges.some(b => b.kind === 'marginalia')
        ).length;
      case 'arena':
        return allRanked.filter(
          a => a.source === 'arena' || a.badges.some(b => b.kind === 'arena')
        ).length;
    }
  };

  const sourcesChecked: HumanWebSourceStatus[] = taskOutcomes.map(item => {
    if (item.unavailableReason !== undefined) {
      return {
        source: item.name,
        label: item.label,
        status: 'unavailable',
        count: 0,
        reason: item.unavailableReason,
      };
    }
    const count = countInRanked(item.name);
    return {
      source: item.name,
      label: item.label,
      status: count > 0 ? 'ok' : 'empty',
      count,
    };
  });

  return {
    query,
    source,
    articles,
    totalAvailable,
    sourcesChecked,
    smallWebDomainCount,
    blogrollEdgeCount,
  };
}
