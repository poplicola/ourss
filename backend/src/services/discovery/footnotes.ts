import { NOT_CLIP_FEED } from '../../utils/clipFeed';
import { prisma } from '../../config/database';
import { excludedUsers } from '../moderationService';
import { findDirectoryEntryByDomain } from '../../data/indieDirectory';
import {
  CitedByEntry,
  DiscoveryCandidate,
  FootnoteSource,
  UserSubLookup,
  getUserSubscriptionLookup,
  isIgnoredDomain,
  matchUserSub,
  normalizeHost,
  normalizeUrlWithScheme,
  prettifyDomainTitle,
  stripHtmlToText,
} from './types';

interface ParsedCommentLink {
  url: string;
  feedUrl?: string;
  title?: string;
}

/**
 * Mine outbound links from community comments (Comment.links JSON) and article bodies
 * across the instance, aggregate by canonical domain, cross-reference the offline indie
 * directory and existing feeds, upsert into `discovered_sources`, and return ranked sources.
 */
export async function extractCommunityFootnotes(userId: string): Promise<FootnoteSource[]> {
  const [excluded, subLookup, existingFeeds, commentsWithLinks, recentArticles] = await Promise.all([
    excludedUsers(userId),
    getUserSubscriptionLookup(userId),
    prisma.feed.findMany({ where: NOT_CLIP_FEED, select: { id: true, url: true, siteUrl: true, title: true, description: true, imageUrl: true } }),
    prisma.comment.findMany({
      where: { links: { not: null } },
      select: {
        id: true,
        articleId: true,
        links: true,
        userId: true,
        user: { select: { id: true, username: true, displayName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    }),
    prisma.article.findMany({
      select: {
        id: true,
        content: true,
        feed: { select: { id: true, title: true, siteUrl: true, url: true } },
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: 250,
    }),
  ]);

  const excludedSet = new Set(excluded);

  const localFeedByHost = new Map<string, (typeof existingFeeds)[number]>();
  for (const f of existingFeeds) {
    const siteHost = normalizeHost(f.siteUrl);
    if (siteHost && !isIgnoredDomain(siteHost)) localFeedByHost.set(siteHost, f);
    const feedHost = normalizeHost(f.url);
    if (feedHost && !isIgnoredDomain(feedHost) && !localFeedByHost.has(feedHost)) {
      localFeedByHost.set(feedHost, f);
    }
  }

  interface AggEntry {
    canonicalUrl: string;
    host: string;
    feedUrl: string | null;
    title: string;
    description: string | null;
    siteUrl: string;
    imageUrl: string | null;
    citedKeys: Set<string>;
    citedBy: Map<string, CitedByEntry>;
    linkedFeeds: Map<string, { id: string; title: string }>;
    sampleArticleId: string | null;
    cadenceLabel: string | null;
    sourceType: string;
  }

  const aggregated = new Map<string, AggEntry>();

  const recordCitation = (opts: {
    rawUrl: string;
    feedUrl?: string | null;
    title?: string | null;
    articleId: string;
    citationKey: string;
    citer?: CitedByEntry;
    sourceFeed?: { id: string; title: string };
  }) => {
    let parsed: URL;
    try {
      parsed = new URL(normalizeUrlWithScheme(opts.rawUrl));
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    } catch {
      return;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!host || isIgnoredDomain(host)) return;

    const dirEntry = findDirectoryEntryByDomain(parsed.toString());
    const localFeed = localFeedByHost.get(host);
    const canonicalSiteUrl = dirEntry?.siteUrl || `https://${host}/`;
    const aggKey = (dirEntry ? normalizeHost(dirEntry.siteUrl) : null) || host;

    let entry = aggregated.get(aggKey);
    if (!entry) {
      entry = {
        canonicalUrl: canonicalSiteUrl,
        host: aggKey,
        feedUrl: opts.feedUrl || dirEntry?.url || localFeed?.url || null,
        title:
          dirEntry?.title ||
          (opts.title && opts.title.trim()) ||
          localFeed?.title ||
          prettifyDomainTitle(host),
        description: dirEntry?.description || localFeed?.description || null,
        siteUrl: canonicalSiteUrl,
        imageUrl: localFeed?.imageUrl || null,
        citedKeys: new Set<string>(),
        citedBy: new Map<string, CitedByEntry>(),
        linkedFeeds: new Map<string, { id: string; title: string }>(),
        sampleArticleId: opts.articleId,
        cadenceLabel: dirEntry?.cadenceLabel || null,
        sourceType: 'footnote',
      };
      aggregated.set(aggKey, entry);
    } else {
      if (!entry.feedUrl && (opts.feedUrl || dirEntry?.url || localFeed?.url)) {
        entry.feedUrl = opts.feedUrl || dirEntry?.url || localFeed?.url || null;
      }
      if (!entry.description && (dirEntry?.description || localFeed?.description)) {
        entry.description = dirEntry?.description || localFeed?.description || null;
      }
      if (!entry.cadenceLabel && dirEntry?.cadenceLabel) {
        entry.cadenceLabel = dirEntry.cadenceLabel;
      }
      if (!dirEntry && opts.title && opts.title.trim() && entry.title === prettifyDomainTitle(host)) {
        entry.title = opts.title.trim();
      }
      if (!entry.sampleArticleId) {
        entry.sampleArticleId = opts.articleId;
      }
    }

    entry.citedKeys.add(opts.citationKey);
    if (opts.citer) {
      entry.citedBy.set(opts.citer.userId, opts.citer);
    }
    if (opts.sourceFeed) {
      entry.linkedFeeds.set(opts.sourceFeed.id, opts.sourceFeed);
    }
  };

  // 1) Scan Comment.links JSON (highest-signal community recommendations)
  for (const comment of commentsWithLinks) {
    if (excludedSet.has(comment.userId) || !comment.links) continue;
    let parsedLinks: ParsedCommentLink[] = [];
    try {
      const raw = JSON.parse(comment.links);
      if (Array.isArray(raw)) parsedLinks = raw;
    } catch {
      continue;
    }

    for (const link of parsedLinks) {
      if (!link || typeof link.url !== 'string') continue;
      recordCitation({
        rawUrl: link.url,
        feedUrl: typeof link.feedUrl === 'string' ? link.feedUrl : null,
        title: typeof link.title === 'string' ? link.title : null,
        articleId: comment.articleId,
        citationKey: `comment:${comment.id}:${link.url}`,
        citer: {
          userId: comment.user.id,
          username: comment.user.username,
          displayName: comment.user.displayName,
        },
      });
    }
  }

  // 2) Scan <a href="https://..."> outbound links inside article content
  const anchorRe = /<a\b[^>]{0,1000}\bhref\s*=\s*(?:"(https?:\/\/[^"]+)"|'(https?:\/\/[^']+)')[^>]{0,1000}>([\s\S]{0,200}?)<\/a>/gi;
  for (const article of recentArticles) {
    if (!article.content) continue;
    const ownHost = normalizeHost(article.feed.siteUrl) || normalizeHost(article.feed.url);
    const seenHostsInArticle = new Set<string>();
    let match: RegExpExecArray | null;
    let countInArticle = 0;

    while ((match = anchorRe.exec(article.content)) !== null && countInArticle < 40) {
      countInArticle++;
      const href = match[1] || match[2];
      if (!href) continue;
      const linkHost = normalizeHost(href);
      if (!linkHost || linkHost === ownHost || seenHostsInArticle.has(linkHost)) continue;
      seenHostsInArticle.add(linkHost);

      const anchorText = stripHtmlToText(match[3]).slice(0, 80);
      const niceTitle = anchorText && anchorText.length >= 3 && !/^https?:\/\//i.test(anchorText) ? anchorText : null;

      recordCitation({
        rawUrl: href,
        title: niceTitle,
        articleId: article.id,
        citationKey: `article:${article.id}:${linkHost}`,
        sourceFeed: { id: article.feed.id, title: article.feed.title },
      });
    }
  }

  // 3) Persist/refresh discovered_sources rows (resilient to read-only errors)
  const sourceContextByUrl = new Map<string, string>();
  const activeCanonicalUrls: string[] = [];

  for (const entry of aggregated.values()) {
    activeCanonicalUrls.push(entry.canonicalUrl);

    const commentCiters = Array.from(entry.citedBy.values()).sort((a, b) =>
      (a.displayName || a.username).localeCompare(b.displayName || b.username)
    );
    const linkedFeedList = Array.from(entry.linkedFeeds.values()).sort((a, b) =>
      a.title.localeCompare(b.title)
    );

    let effectiveCitedBy: CitedByEntry[];
    if (commentCiters.length > 0) {
      effectiveCitedBy = commentCiters;
      const names = commentCiters.slice(0, 3).map(c => c.displayName || `@${c.username}`);
      sourceContextByUrl.set(entry.canonicalUrl, `Cited by ${names.join(', ')}`);
    } else if (linkedFeedList.length > 0) {
      effectiveCitedBy = linkedFeedList.map(f => ({
        userId: `feed:${f.id}`,
        username: f.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'feed',
        displayName: f.title,
      }));
      const feedNames = linkedFeedList.slice(0, 2).map(f => f.title);
      sourceContextByUrl.set(entry.canonicalUrl, `Linked in ${feedNames.join(', ')}`);
    } else {
      effectiveCitedBy = [];
    }

    const citedCount = Math.max(1, entry.citedKeys.size);
    try {
      await prisma.discoveredSource.upsert({
        where: { url: entry.canonicalUrl },
        create: {
          url: entry.canonicalUrl,
          feedUrl: entry.feedUrl,
          title: entry.title,
          description: entry.description,
          siteUrl: entry.siteUrl,
          imageUrl: entry.imageUrl,
          sourceType: entry.sourceType,
          citedCount,
          citedByJson: effectiveCitedBy.length > 0 ? JSON.stringify(effectiveCitedBy) : null,
          sampleArticleId: entry.sampleArticleId,
          cadenceLabel: entry.cadenceLabel,
        },
        update: {
          feedUrl: entry.feedUrl ?? undefined,
          title: entry.title,
          description: entry.description ?? undefined,
          siteUrl: entry.siteUrl,
          imageUrl: entry.imageUrl ?? undefined,
          citedCount,
          citedByJson: effectiveCitedBy.length > 0 ? JSON.stringify(effectiveCitedBy) : null,
          sampleArticleId: entry.sampleArticleId ?? undefined,
          cadenceLabel: entry.cadenceLabel ?? undefined,
        },
      });
    } catch (err) {
      console.warn('Could not upsert discovered_source:', entry.canonicalUrl, err instanceof Error ? err.message : err);
    }
  }

  // Prune stale/superseded footnote rows (e.g. non-canonical subdomain duplicates)
  if (activeCanonicalUrls.length > 0) {
    try {
      await prisma.discoveredSource.deleteMany({
        where: {
          sourceType: 'footnote',
          url: { notIn: activeCanonicalUrls },
        },
      });
    } catch {
      // ignore if read-only
    }
  }

  // 4) Read back deterministically ordered discovered_sources, filtering out excluded users
  const rows = await prisma.discoveredSource.findMany({
    orderBy: [{ citedCount: 'desc' }, { title: 'asc' }, { url: 'asc' }],
    take: 60,
  });

  const results: FootnoteSource[] = rows.map(row => {
    let citedBy: CitedByEntry[] = [];
    if (row.citedByJson) {
      try {
        const parsed = JSON.parse(row.citedByJson);
        if (Array.isArray(parsed)) {
          citedBy = parsed.filter(
            (c: CitedByEntry) => c && typeof c.userId === 'string' && !excludedSet.has(c.userId)
          );
        }
      } catch {
        citedBy = [];
      }
    }

    const dirFallback = findDirectoryEntryByDomain(row.url) || (row.feedUrl ? findDirectoryEntryByDomain(row.feedUrl) : undefined);
    const feedUrl = row.feedUrl || dirFallback?.url || null;
    const description = row.description || dirFallback?.description || null;
    const cadenceLabel = row.cadenceLabel || dirFallback?.cadenceLabel || null;
    const siteUrl = row.siteUrl || dirFallback?.siteUrl || row.url;

    let sourceContext = sourceContextByUrl.get(row.url) || null;
    if (!sourceContext && citedBy.length > 0) {
      const first = citedBy[0];
      if (first.userId.startsWith('feed:')) {
        const feedNames = citedBy.slice(0, 2).map(c => c.displayName || c.username);
        sourceContext = `Linked in ${feedNames.join(', ')}`;
      } else {
        sourceContext = `Cited by ${citedBy.slice(0, 3).map(c => c.displayName || `@${c.username}`).join(', ')}`;
      }
    }

    const subState = matchUserSub(subLookup, feedUrl, siteUrl, null);
    return {
      id: row.id,
      url: row.url,
      feedUrl,
      title: row.title,
      description,
      siteUrl,
      imageUrl: row.imageUrl,
      sourceType: row.sourceType,
      citedCount: row.citedCount,
      citedBy,
      sourceContext,
      sampleArticleId: row.sampleArticleId,
      cadenceLabel,
      lastPostAt: row.lastPostAt ? row.lastPostAt.toISOString() : null,
      isSubscribed: subState.isSubscribed,
    };
  });

  results.sort(
    (a, b) =>
      b.citedCount - a.citedCount ||
      a.title.localeCompare(b.title) ||
      a.url.localeCompare(b.url)
  );

  return results;
}

export function footnoteToCandidate(fn: FootnoteSource, subLookup: UserSubLookup): DiscoveryCandidate {
  const subState = matchUserSub(subLookup, fn.feedUrl, fn.siteUrl || fn.url, null);
  return {
    id: `footnote:${fn.id}`,
    title: fn.title,
    url: fn.feedUrl || fn.url,
    feedUrl: fn.feedUrl,
    siteUrl: fn.siteUrl || fn.url,
    description: fn.description,
    imageUrl: fn.imageUrl,
    source: 'footnote',
    citedCount: fn.citedCount,
    citedBy: fn.citedBy,
    note: fn.sourceContext,
    cadenceLabel: fn.cadenceLabel,
    lastPostAt: fn.lastPostAt,
    isSubscribed: subState.isSubscribed,
    subscriptionId: subState.subscriptionId,
    currentCadence: subState.currentCadence,
    verified: Boolean(fn.feedUrl),
  };
}
