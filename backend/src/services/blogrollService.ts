import { NOT_CLIP_FEED } from '../utils/clipFeed';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { safeFetch } from '../utils/safeFetch';
import { excludedUsers } from './moderationService';
import {
  findDirectoryEntryByDomain,
  getRegistrableDomain,
} from '../data/indieDirectory';
import {
  lookupSmallWebDomains,
  normalizeSmallWebDomain,
} from './smallwebService';

const USER_AGENT = 'ourss Blogroll Graph/1.0';
const BLOGROLL_FETCH_TIMEOUT_MS = 3_000;
const BLOGROLL_MAX_BYTES = 512 * 1024;
const MINER_INITIAL_DELAY_MS = 20_000;
const MINER_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_BLOGROLL_CRAWL_FEEDS_PER_CYCLE = 2;

const MULTI_TENANT_ROOTS = new Set([
  'github.io',
  'gitlab.io',
  'substack.com',
  'buttondown.com',
  'buttondown.email',
  'feedpress.me',
  'feedburner.com',
  'wordpress.com',
  'blogspot.com',
  'medium.com',
  'tumblr.com',
  'neocities.org',
  'bearblog.dev',
  'bsky.app',
  'climateaction.tech',
  'ghost.io',
  'beehiiv.com',
  'netlify.app',
  'vercel.app',
  'pages.dev',
  'micro.blog',
  'pika.page',
  'leaflet.pub',
  'mataroa.blog',
  'prose.sh',
  'dreamwidth.org',
  'livejournal.com',
]);

/**
 * Exact hosts and root domains that are social megaplatforms, CDNs, URL shorteners,
 * trackers, or encyclopedic utility hosts — never indie blogroll endorsements.
 */
const NOISY_DOMAINS = new Set([
  // Social & shorteners
  'twitter.com',
  'x.com',
  't.co',
  'twimg.com',
  'facebook.com',
  'fb.com',
  'fb.me',
  'fbcdn.net',
  'instagram.com',
  'cdninstagram.com',
  'threads.net',
  'tiktok.com',
  'linkedin.com',
  'lnkd.in',
  'pinterest.com',
  'pin.it',
  'snapchat.com',
  'whatsapp.com',
  't.me',
  'telegram.me',
  'discord.com',
  'discord.gg',
  'slack.com',
  'zoom.us',
  // Video, audio, retail, aggregators
  'youtube.com',
  'youtu.be',
  'vimeo.com',
  'twitch.tv',
  'spotify.com',
  'soundcloud.com',
  'reddit.com',
  'redd.it',
  'news.ycombinator.com',
  'amazon.com',
  'amzn.to',
  'amzn.eu',
  'amazon.co.uk',
  'amazon.de',
  'amazon.ca',
  'amazon.co.jp',
  'ebay.com',
  'etsy.com',
  'walmart.com',
  'target.com',
  'shopify.com',
  'goodreads.com',
  // Reference / web archives / standards
  'wikipedia.org',
  'wikimedia.org',
  'wikidata.org',
  'wiktionary.org',
  'archive.org',
  'archive.is',
  'archive.ph',
  'archive.today',
  'w3.org',
  'schema.org',
  'creativecommons.org',
  'ietf.org',
  'doi.org',
  // Big tech, clouds, CDNs, trackers, shorteners
  'google.com',
  'goo.gl',
  'g.co',
  'googleapis.com',
  'googleusercontent.com',
  'gstatic.com',
  'googletagmanager.com',
  'google-analytics.com',
  'googlesyndication.com',
  'googleadservices.com',
  'doubleclick.net',
  'apple.com',
  'icloud.com',
  'mzstatic.com',
  'microsoft.com',
  'live.com',
  'bing.com',
  'aka.ms',
  'bit.ly',
  'tinyurl.com',
  'ow.ly',
  'buff.ly',
  'is.gd',
  'rb.gy',
  'cutt.ly',
  'dlvr.it',
  'ift.tt',
  'feedburner.com',
  'mailchi.mp',
  'list-manage.com',
  'constantcontact.com',
  'substackcdn.com',
  // CDNs / image / media hosts
  'imgur.com',
  'giphy.com',
  'flickr.com',
  'unsplash.com',
  'pexels.com',
  'gettyimages.com',
  'shutterstock.com',
  'jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'cloudflare.com',
  'amazonaws.com',
  'cloudfront.net',
  'fastly.net',
  'akamaihd.net',
  'wp.com',
  'gravatar.com',
  'githubusercontent.com',
  'gist.github.com',
  // Ad / analytics networks
  'adnxs.com',
  'criteo.com',
  'criteo.net',
  'taboola.com',
  'outbrain.com',
  'hotjar.com',
  'segment.com',
  'segment.io',
  'intercom.io',
  'quantserve.com',
  'scorecardresearch.com',
  'chartbeat.com',
  'mixpanel.com',
  'amplitude.com',
]);

const GENERIC_ANCHOR_TEXTS = new Set([
  'here',
  'click here',
  'link',
  'source',
  'this',
  'that',
  'read more',
  'more',
  'continue reading',
  'permalink',
  'via',
  'article',
  'post',
  'essay',
  'website',
  'site',
  'blog',
  'homepage',
  'home',
  'feed',
  'rss',
  'atom',
  'subscribe',
  'share',
  'comment',
  'comments',
  'reply',
]);

const ASSET_EXTENSION_RE =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|map|woff2?|ttf|eot|mp3|mp4|webm|ogg|wav|zip|tar|gz|dmg|exe)$/i;

const NOISY_SUBDOMAIN_PREFIX_RE =
  /^(?:cdn|static|assets|images|img|media|ads|ad|track|click|pixel|analytics|metrics|fonts|s3|files|downloads?)\d*\./i;

const GITHUB_NOISE_PATH_RE =
  /^\/(?:[^/]+\/[^/]+\/(?:issues|pull|pulls|commit|commits|blob|tree|actions|discussions|sponsors|compare|raw|releases|archive|stargazers|forks|watchers|network|graphs)\b|issues\b|pulls\b|login\b|signup\b|join\b|settings\b|search\b|topics\b|explore\b|marketplace\b|sponsors\b|features\b|pricing\b|about\b|$)/i;

export interface NeighborhoodVoucher {
  feedId: string;
  feedTitle: string;
  edgeKind: 'blogroll' | 'outlink';
  seenCount: number;
}

export interface NeighborhoodSite {
  domain: string;
  url: string;
  feedUrl: string | null;
  title: string;
  description: string | null;
  voucherCount: number;
  totalCitations: number;
  vouchedBy: NeighborhoodVoucher[];
  edgeKinds: string[];
  inSmallWeb: boolean;
  isSubscribed: boolean;
  lastSeenAt: string;
}

export interface NeighborhoodStats {
  totalEdges: number;
  crawledFeedCount: number;
  lastMinedAt: string | null;
}

export interface NeighborhoodResult {
  sites: NeighborhoodSite[];
  totalCitations: number;
  edgeCount: number;
  edgesTotal: number;
  crawledFeedCount: number;
  lastMinedAt: string | null;
}

export interface OutlinkMineResult {
  feedsScanned: number;
  articlesScanned: number;
  edgesUpserted: number;
}

export interface BlogrollCrawlResult {
  feedId: string;
  edgesRecorded: number;
  source: 'opml' | 'page' | 'none';
}

function stripTags(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanFallbackTitle(domain: string): string {
  return domain;
}

function normalizeUrlKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const withScheme = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
    const parsed = new URL(withScheme);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${host}${pathname}${parsed.search}`.toLowerCase();
  } catch {
    return null;
  }
}

export function isNoisyOutlinkUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  if (!host || !host.includes('.')) return true;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.invalid') ||
    host.endsWith('.example') ||
    host.endsWith('.test') ||
    host === 'example.com' ||
    host === 'example.org' ||
    host === 'example.net'
  ) {
    return true;
  }

  const selfHost = normalizeSmallWebDomain(env.BASE_URL);
  if (selfHost && host === selfHost) return true;
  const frontendHost = env.FRONTEND_URL ? normalizeSmallWebDomain(env.FRONTEND_URL) : null;
  if (frontendHost && host === frontendHost) return true;

  if (NOISY_SUBDOMAIN_PREFIX_RE.test(host)) return true;
  if (ASSET_EXTENSION_RE.test(parsed.pathname)) return true;

  if (NOISY_DOMAINS.has(host)) return true;
  const root = getRegistrableDomain(host);
  if (root && NOISY_DOMAINS.has(root)) return true;

  // Exclude GitHub issue/PR/code-browser noise while still allowing personal github.io blogs
  if (host === 'github.com' && GITHUB_NOISE_PATH_RE.test(parsed.pathname)) {
    return true;
  }

  return false;
}

function isSameSourceSite(
  sourceHosts: string[],
  sourceRoots: string[],
  targetHost: string
): boolean {
  if (sourceHosts.includes(targetHost)) return true;
  const targetRoot = getRegistrableDomain(targetHost);
  if (targetRoot && !MULTI_TENANT_ROOTS.has(targetRoot) && sourceRoots.includes(targetRoot)) {
    return true;
  }
  return false;
}

function cleanAnchorTitle(rawText: string | null | undefined): string | null {
  if (!rawText) return null;
  const cleaned = stripTags(rawText).slice(0, 100).trim();
  if (cleaned.length < 3) return null;
  if (/^https?:\/\//i.test(cleaned)) return null;
  if (GENERIC_ANCHOR_TEXTS.has(cleaned.toLowerCase())) return null;
  return cleaned;
}

function canonicalizeTargetUrl(parsed: URL): string {
  const clean = new URL(parsed.toString());
  clean.hash = '';
  for (const key of Array.from(clean.searchParams.keys())) {
    if (/^(?:utm_[a-z0-9_-]*|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|source)$/i.test(key)) {
      clean.searchParams.delete(key);
    }
  }
  return clean.toString();
}

function getSourceIdentity(feed: { url: string; siteUrl: string | null }): {
  hosts: string[];
  roots: string[];
} {
  const hosts: string[] = [];
  const roots: string[] = [];
  for (const candidate of [feed.siteUrl, feed.url]) {
    const h = normalizeSmallWebDomain(candidate);
    if (!h) continue;
    if (!hosts.includes(h)) hosts.push(h);
    const r = getRegistrableDomain(h);
    if (r && !MULTI_TENANT_ROOTS.has(r) && !roots.includes(r)) {
      roots.push(r);
    }
  }
  return { hosts, roots };
}

/**
 * Scan recent articles across subscribed feeds (and Comment.links on those articles),
 * extract clean external outbound links, and upsert `(sourceFeedId, targetDomain)`
 * edges into `blogroll_edges`.
 */
export async function mineOutlinksFromSubscribedArticles(
  userId?: string
): Promise<OutlinkMineResult> {
  const subscribedFeedIds = userId
    ? (
        await prisma.subscription.findMany({
          where: { userId },
          select: { feedId: true },
        })
      ).map(s => s.feedId)
    : Array.from(
        new Set(
          (
            await prisma.subscription.findMany({
              where: { user: { suspended: false } },
              select: { feedId: true },
            })
          ).map(s => s.feedId)
        )
      );

  if (subscribedFeedIds.length === 0) {
    return { feedsScanned: 0, articlesScanned: 0, edgesUpserted: 0 };
  }

  const [feeds, articles, allLocalFeeds] = await Promise.all([
    prisma.feed.findMany({
      where: { id: { in: subscribedFeedIds } },
      select: { id: true, url: true, siteUrl: true, title: true },
    }),
    prisma.article.findMany({
      where: { feedId: { in: subscribedFeedIds } },
      select: {
        id: true,
        feedId: true,
        content: true,
        publishedAt: true,
        createdAt: true,
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: 600,
    }),
    prisma.feed.findMany({
      where: NOT_CLIP_FEED,
      select: { id: true, url: true, siteUrl: true, title: true },
    }),
  ]);

  const articleIds = articles.map(a => a.id);
  const commentsWithLinks = articleIds.length
    ? await prisma.comment.findMany({
        where: {
          articleId: { in: articleIds },
          links: { not: null },
          user: { suspended: false },
        },
        select: {
          id: true,
          articleId: true,
          links: true,
          createdAt: true,
          article: { select: { feedId: true } },
        },
        take: 400,
      })
    : [];

  const feedById = new Map(feeds.map(f => [f.id, f]));
  const sourceIdentityByFeedId = new Map(feeds.map(f => [f.id, getSourceIdentity(f)]));

  const localFeedByDomain = new Map<string, { url: string; title: string }>();
  for (const lf of allLocalFeeds) {
    const sh = normalizeSmallWebDomain(lf.siteUrl);
    if (sh && !localFeedByDomain.has(sh)) localFeedByDomain.set(sh, { url: lf.url, title: lf.title });
    const fh = normalizeSmallWebDomain(lf.url);
    if (fh && !localFeedByDomain.has(fh)) localFeedByDomain.set(fh, { url: lf.url, title: lf.title });
  }

  interface EdgeAgg {
    sourceFeedId: string;
    targetDomain: string;
    targetUrl: string;
    targetFeedUrl: string | null;
    targetTitle: string | null;
    citations: Set<string>;
    lastSeenAt: Date;
  }

  const aggregated = new Map<string, EdgeAgg>();

  const recordLink = (opts: {
    sourceFeedId: string;
    rawUrl: string;
    title?: string | null;
    feedUrl?: string | null;
    citationKey: string;
    seenAt: Date;
  }) => {
    let parsed: URL;
    try {
      const withScheme = /^https?:\/\//i.test(opts.rawUrl.trim())
        ? opts.rawUrl.trim()
        : `https://${opts.rawUrl.trim()}`;
      parsed = new URL(withScheme);
    } catch {
      return;
    }

    const fullUrl = canonicalizeTargetUrl(parsed);
    if (isNoisyOutlinkUrl(fullUrl)) return;

    const targetDomain = normalizeSmallWebDomain(parsed.hostname);
    if (!targetDomain) return;

    const sourceIdent = sourceIdentityByFeedId.get(opts.sourceFeedId);
    if (sourceIdent && isSameSourceSite(sourceIdent.hosts, sourceIdent.roots, targetDomain)) {
      return;
    }

    const dirEntry = findDirectoryEntryByDomain(fullUrl);
    const localFeed = localFeedByDomain.get(targetDomain);
    const canonicalDomain =
      (dirEntry ? normalizeSmallWebDomain(dirEntry.siteUrl) : null) || targetDomain;

    // Also re-check self-domain after canonicalizing subdomain via directory
    if (sourceIdent && isSameSourceSite(sourceIdent.hosts, sourceIdent.roots, canonicalDomain)) {
      return;
    }

    const aggKey = `${opts.sourceFeedId}::${canonicalDomain}`;
    let entry = aggregated.get(aggKey);
    const candidateTitle =
      dirEntry?.title ||
      cleanAnchorTitle(opts.title) ||
      localFeed?.title ||
      null;
    const candidateFeedUrl = opts.feedUrl || dirEntry?.url || localFeed?.url || null;

    if (!entry) {
      entry = {
        sourceFeedId: opts.sourceFeedId,
        targetDomain: canonicalDomain,
        targetUrl: fullUrl,
        targetFeedUrl: candidateFeedUrl,
        targetTitle: candidateTitle,
        citations: new Set([opts.citationKey]),
        lastSeenAt: opts.seenAt,
      };
      aggregated.set(aggKey, entry);
    } else {
      entry.citations.add(opts.citationKey);
      if (opts.seenAt > entry.lastSeenAt) {
        entry.lastSeenAt = opts.seenAt;
      }
      if (!entry.targetFeedUrl && candidateFeedUrl) {
        entry.targetFeedUrl = candidateFeedUrl;
      }
      if (!entry.targetTitle && candidateTitle) {
        entry.targetTitle = candidateTitle;
      }
    }
  };

  // 1) Scan outbound <a href="http(s)://..."> links in article HTML
  const anchorRe =
    /<a\b[^>]{0,1000}\bhref\s*=\s*(?:"(https?:\/\/[^"]+)"|'(https?:\/\/[^']+)')[^>]{0,1000}>([\s\S]{0,240}?)<\/a>/gi;

  for (const article of articles) {
    if (!article.content || !feedById.has(article.feedId)) continue;
    const seenAt = article.publishedAt ?? article.createdAt;
    anchorRe.lastIndex = 0;
    let match: RegExpExecArray | null;
    let countInArticle = 0;

    while ((match = anchorRe.exec(article.content)) !== null && countInArticle < 60) {
      countInArticle++;
      const href = match[1] || match[2];
      if (!href) continue;
      recordLink({
        sourceFeedId: article.feedId,
        rawUrl: href,
        title: match[3],
        citationKey: `article:${article.id}:${href}`,
        seenAt,
      });
    }
  }

  // 2) Scan Comment.links JSON attached to those articles
  for (const comment of commentsWithLinks) {
    if (!comment.links || !feedById.has(comment.article.feedId)) continue;
    let parsedLinks: Array<{ url?: unknown; feedUrl?: unknown; title?: unknown }> = [];
    try {
      const raw = JSON.parse(comment.links);
      if (Array.isArray(raw)) parsedLinks = raw;
    } catch {
      continue;
    }

    for (const link of parsedLinks) {
      if (!link || typeof link.url !== 'string') continue;
      recordLink({
        sourceFeedId: comment.article.feedId,
        rawUrl: link.url,
        feedUrl: typeof link.feedUrl === 'string' ? link.feedUrl : null,
        title: typeof link.title === 'string' ? link.title : null,
        citationKey: `comment:${comment.id}:${link.url}`,
        seenAt: comment.createdAt,
      });
    }
  }

  if (aggregated.size === 0) {
    return { feedsScanned: feeds.length, articlesScanned: articles.length, edgesUpserted: 0 };
  }

  // Batch enrich discovered domains from Kagi Small Web index
  const uniqueDomains = Array.from(new Set(Array.from(aggregated.values()).map(e => e.targetDomain)));
  const smallwebMap = await lookupSmallWebDomains(uniqueDomains);

  // Preserve existing `edgeKind: 'blogroll'` where already discovered via blogroll crawl
  const existingEdges = await prisma.blogrollEdge.findMany({
    where: { sourceFeedId: { in: subscribedFeedIds } },
    select: { sourceFeedId: true, targetDomain: true, edgeKind: true, seenCount: true },
  });
  const existingMap = new Map(
    existingEdges.map(e => [`${e.sourceFeedId}::${e.targetDomain}`, e])
  );

  let edgesUpserted = 0;
  for (const [key, entry] of aggregated.entries()) {
    const sw = smallwebMap.get(entry.targetDomain);
    const resolvedFeedUrl = entry.targetFeedUrl || sw?.feedUrl || null;
    const resolvedTitle =
      entry.targetTitle || sw?.title || cleanFallbackTitle(entry.targetDomain);
    const existing = existingMap.get(key);
    const seenCount = Math.max(1, entry.citations.size);

    try {
      await prisma.blogrollEdge.upsert({
        where: {
          sourceFeedId_targetDomain: {
            sourceFeedId: entry.sourceFeedId,
            targetDomain: entry.targetDomain,
          },
        },
        create: {
          sourceFeedId: entry.sourceFeedId,
          targetDomain: entry.targetDomain,
          targetUrl: entry.targetUrl,
          targetFeedUrl: resolvedFeedUrl,
          targetTitle: resolvedTitle,
          edgeKind: 'outlink',
          seenCount,
          lastSeenAt: entry.lastSeenAt,
        },
        update: {
          targetUrl: entry.targetUrl,
          targetFeedUrl: resolvedFeedUrl ?? undefined,
          targetTitle: resolvedTitle,
          edgeKind: existing?.edgeKind === 'blogroll' ? 'blogroll' : 'outlink',
          seenCount: existing?.edgeKind === 'blogroll'
            ? Math.max(existing.seenCount, seenCount)
            : seenCount,
          lastSeenAt: entry.lastSeenAt,
        },
      });
      edgesUpserted++;
    } catch (error) {
      console.warn(
        'Could not upsert blogroll edge:',
        entry.targetDomain,
        error instanceof Error ? error.message : error
      );
    }
  }

  return {
    feedsScanned: feeds.length,
    articlesScanned: articles.length,
    edgesUpserted,
  };
}

function parseOpmlOutlines(
  opmlXml: string
): Array<{ url: string; feedUrl: string | null; title: string | null }> {
  const results: Array<{ url: string; feedUrl: string | null; title: string | null }> = [];
  const outlineRe = /<outline\b([^>]{1,2048})\/?>/gi;
  let match: RegExpExecArray | null;

  while ((match = outlineRe.exec(opmlXml)) !== null && results.length < 80) {
    const attrs = match[1];
    const xmlUrl = /\bxmlUrl\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrs);
    const htmlUrl = /\bhtmlUrl\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrs);
    const titleAttr = /\btitle\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrs);
    const textAttr = /\btext\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrs);

    const feedUrl = xmlUrl?.[1] || xmlUrl?.[2] || null;
    const siteUrl = htmlUrl?.[1] || htmlUrl?.[2] || feedUrl;
    if (!siteUrl || !/^https?:\/\//i.test(siteUrl)) continue;

    const title = cleanAnchorTitle(titleAttr?.[1] || titleAttr?.[2] || textAttr?.[1] || textAttr?.[2] || '');
    results.push({
      url: siteUrl,
      feedUrl: feedUrl && /^https?:\/\//i.test(feedUrl) ? feedUrl : null,
      title,
    });
  }

  return results;
}

function extractBlogrollLinksFromHtml(
  html: string,
  baseUrl: string
): Array<{ url: string; title: string | null }> {
  // Isolate main content if present and strip chrome/nav/footer so boilerplate links aren't counted
  const mainMatch = /<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/i.exec(html);
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  let slice = mainMatch?.[1] || bodyMatch?.[1] || html;
  slice = slice
    .replace(/<(?:script|style|nav|header|footer|aside|form|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|nav|header|footer|aside|form|noscript)>/gi, ' ');

  const results: Array<{ url: string; title: string | null }> = [];
  const anchorRe =
    /<a\b[^>]{0,1000}\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]{0,1000}>([\s\S]{0,200}?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = anchorRe.exec(slice)) !== null && results.length < 80) {
    const rawHref = (match[1] || match[2] || '').trim();
    if (!rawHref || rawHref.startsWith('#') || /^(?:mailto:|javascript:|tel:)/i.test(rawHref)) {
      continue;
    }
    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      results.push({
        url: canonicalizeTargetUrl(resolved),
        title: cleanAnchorTitle(match[3]),
      });
    } catch {
      continue;
    }
  }

  return results;
}

/**
 * Politely check a feed's site for an OPML blogroll `<link rel="alternate" type="text/x-opml">`
 * or dedicated `/blogroll`, `/links`, or `/reads` page via `safeFetch` (3s timeout).
 */
export async function crawlBlogrollPagesForFeed(feed: {
  id: string;
  url: string;
  siteUrl: string | null;
  title?: string;
}): Promise<BlogrollCrawlResult> {
  if (!feed.siteUrl) {
    return { feedId: feed.id, edgesRecorded: 0, source: 'none' };
  }

  let siteParsed: URL;
  try {
    siteParsed = new URL(/^https?:\/\//i.test(feed.siteUrl) ? feed.siteUrl : `https://${feed.siteUrl}`);
  } catch {
    return { feedId: feed.id, edgesRecorded: 0, source: 'none' };
  }

  const siteDomain = normalizeSmallWebDomain(siteParsed.hostname);
  if (!siteDomain || isNoisyOutlinkUrl(siteParsed.toString())) {
    return { feedId: feed.id, edgesRecorded: 0, source: 'none' };
  }

  const sourceIdent = getSourceIdentity(feed);
  const origin = `${siteParsed.protocol}//${siteParsed.host}`;

  const saveBlogrollEntries = async (
    entries: Array<{ url: string; feedUrl?: string | null; title?: string | null }>
  ): Promise<number> => {
    const byDomain = new Map<
      string,
      { targetUrl: string; targetFeedUrl: string | null; targetTitle: string | null }
    >();

    for (const item of entries) {
      if (isNoisyOutlinkUrl(item.url)) continue;
      const domain = normalizeSmallWebDomain(item.url);
      if (!domain || isSameSourceSite(sourceIdent.hosts, sourceIdent.roots, domain)) continue;
      if (byDomain.has(domain)) continue;
      const dir = findDirectoryEntryByDomain(item.url);
      byDomain.set(domain, {
        targetUrl: item.url,
        targetFeedUrl: item.feedUrl || dir?.url || null,
        targetTitle: dir?.title || item.title || cleanFallbackTitle(domain),
      });
      if (byDomain.size >= 40) break;
    }

    if (byDomain.size === 0) return 0;

    const smallwebMap = await lookupSmallWebDomains(Array.from(byDomain.keys()));
    const now = new Date();
    let recorded = 0;

    for (const [targetDomain, info] of byDomain.entries()) {
      const sw = smallwebMap.get(targetDomain);
      try {
        await prisma.blogrollEdge.upsert({
          where: {
            sourceFeedId_targetDomain: {
              sourceFeedId: feed.id,
              targetDomain,
            },
          },
          create: {
            sourceFeedId: feed.id,
            targetDomain,
            targetUrl: info.targetUrl,
            targetFeedUrl: info.targetFeedUrl || sw?.feedUrl || null,
            targetTitle: info.targetTitle || sw?.title || cleanFallbackTitle(targetDomain),
            edgeKind: 'blogroll',
            seenCount: 1,
            lastSeenAt: now,
          },
          update: {
            targetUrl: info.targetUrl,
            targetFeedUrl: info.targetFeedUrl || sw?.feedUrl || undefined,
            targetTitle: info.targetTitle || sw?.title || undefined,
            edgeKind: 'blogroll',
            lastSeenAt: now,
          },
        });
        recorded++;
      } catch {
        // Ignore individual row conflicts
      }
    }

    return recorded;
  };

  // 1) Check homepage for <link rel="alternate" type="text/x-opml">
  try {
    const homeRes = await safeFetch(siteParsed.toString(), {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      },
      timeoutMs: BLOGROLL_FETCH_TIMEOUT_MS,
      maxBytes: BLOGROLL_MAX_BYTES,
    });

    if (homeRes.ok) {
      const html = await homeRes.text();
      const linkRe = /<link\b[^>]{1,1024}>/gi;
      let linkMatch: RegExpExecArray | null;
      let opmlHref: string | null = null;

      while ((linkMatch = linkRe.exec(html)) !== null) {
        const tag = linkMatch[0];
        const rel = (/\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)?.[1] ||
          /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)?.[2] || '').toLowerCase();
        const type = (/\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)?.[1] ||
          /\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)?.[2] || '').toLowerCase();
        const href =
          /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag)?.[1] ||
          /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag)?.[2] ||
          null;
        if (!href) continue;
        if (
          rel.includes('alternate') &&
          (type.includes('text/x-opml') || type.includes('opml') || /\.opml(?:\?|$)/i.test(href))
        ) {
          try {
            opmlHref = new URL(href, siteParsed.toString()).toString();
            break;
          } catch {
            // ignore malformed href
          }
        }
      }

      if (opmlHref) {
        try {
          const opmlRes = await safeFetch(opmlHref, {
            headers: {
              'User-Agent': USER_AGENT,
              Accept: 'text/x-opml, application/xml, text/xml, */*',
            },
            timeoutMs: BLOGROLL_FETCH_TIMEOUT_MS,
            maxBytes: BLOGROLL_MAX_BYTES,
          });
          if (opmlRes.ok) {
            const outlines = parseOpmlOutlines(await opmlRes.text());
            const recorded = await saveBlogrollEntries(outlines);
            if (recorded > 0) {
              return { feedId: feed.id, edgesRecorded: recorded, source: 'opml' };
            }
          }
        } catch {
          // Continue to standard blogroll paths
        }
      }
    }
  } catch {
    // Homepage unreachable; still try nothing further if site is down
    return { feedId: feed.id, edgesRecorded: 0, source: 'none' };
  }

  // 2) Politely check /blogroll, /links, /reads
  for (const suffix of ['/blogroll', '/links', '/reads']) {
    const candidateUrl = `${origin}${suffix}`;
    try {
      const res = await safeFetch(candidateUrl, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        },
        timeoutMs: BLOGROLL_FETCH_TIMEOUT_MS,
        maxBytes: BLOGROLL_MAX_BYTES,
      });
      if (!res.ok) continue;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType && !contentType.includes('html') && !contentType.includes('xml')) continue;
      const body = await res.text();
      if (contentType.includes('opml') || /<opml\b/i.test(body)) {
        const outlines = parseOpmlOutlines(body);
        const recorded = await saveBlogrollEntries(outlines);
        if (recorded > 0) {
          return { feedId: feed.id, edgesRecorded: recorded, source: 'opml' };
        }
      } else {
        const links = extractBlogrollLinksFromHtml(body, candidateUrl);
        const recorded = await saveBlogrollEntries(links);
        if (recorded > 0) {
          return { feedId: feed.id, edgesRecorded: recorded, source: 'page' };
        }
      }
    } catch {
      // Try next candidate path
    }
  }

  return { feedId: feed.id, edgesRecorded: 0, source: 'none' };
}

/**
 * 2-hop trust neighborhood: sites vouched for by the feeds the user (or community)
 * subscribes to, EXCLUDING feeds the user already subscribes to, ranked by
 * `voucherCount DESC, totalCitations DESC`, and enriched with Kagi Small Web receipts.
 */
export async function getNeighborhoodForUser(
  userId: string,
  query?: string,
  limit = 30
): Promise<NeighborhoodResult> {
  const cappedLimit = Math.max(1, Math.min(100, limit));
  const emptyResult: NeighborhoodResult = {
    sites: [],
    totalCitations: 0,
    edgeCount: 0,
    edgesTotal: 0,
    crawledFeedCount: 0,
    lastMinedAt: null,
  };
  const [userSubs, excluded] = await Promise.all([
    prisma.subscription.findMany({
      where: { userId },
      include: { feed: { select: { id: true, url: true, siteUrl: true, title: true } } },
    }),
    excludedUsers(userId),
  ]);

  const subscribedFeedIds = userSubs.map(s => s.feedId);
  const subscribedDomains = new Set<string>();
  const subscribedRoots = new Set<string>();
  const subscribedFeedUrlKeys = new Set<string>();

  for (const sub of userSubs) {
    const uk = normalizeUrlKey(sub.feed.url);
    if (uk) subscribedFeedUrlKeys.add(uk);
    for (const candidate of [sub.feed.siteUrl, sub.feed.url]) {
      const h = normalizeSmallWebDomain(candidate);
      if (h) {
        subscribedDomains.add(h);
        const root = getRegistrableDomain(h);
        if (root && !MULTI_TENANT_ROOTS.has(root)) {
          subscribedRoots.add(root);
        }
      }
    }
  }

  // Prefer edges from the user's own subscribed feeds; mine once on-demand if none persisted yet
  let edges = subscribedFeedIds.length
    ? await prisma.blogrollEdge.findMany({
        where: { sourceFeedId: { in: subscribedFeedIds } },
        include: { sourceFeed: { select: { id: true, title: true } } },
      })
    : [];

  if (!env.DEMO_MODE && subscribedFeedIds.length > 0 && edges.length === 0) {
    await mineOutlinksFromSubscribedArticles(userId);
    edges = await prisma.blogrollEdge.findMany({
      where: { sourceFeedId: { in: subscribedFeedIds } },
      include: { sourceFeed: { select: { id: true, title: true } } },
    });
  }

  // Fallback for users with 0 subscriptions (or feeds with no outlinks yet): community neighborhood
  if (edges.length === 0) {
    const communitySubs = await prisma.subscription.findMany({
      where: {
        userId: { notIn: excluded },
        user: { suspended: false },
      },
      select: { feedId: true },
      distinct: ['feedId'],
      take: 200,
    });
    const communityFeedIds = communitySubs.map(s => s.feedId);
    if (communityFeedIds.length > 0) {
      edges = await prisma.blogrollEdge.findMany({
        where: { sourceFeedId: { in: communityFeedIds } },
        include: { sourceFeed: { select: { id: true, title: true } } },
      });
    }
  }

  if (edges.length === 0) return emptyResult;

  const crawledFeedIds = new Set<string>();
  let latestEdgeTime = 0;
  for (const edge of edges) {
    crawledFeedIds.add(edge.sourceFeedId);
    const t = edge.lastSeenAt.getTime();
    if (t > latestEdgeTime) latestEdgeTime = t;
  }
  const lastMinedAt = latestEdgeTime > 0 ? new Date(latestEdgeTime).toISOString() : null;

  const isAlreadySubscribed = (domain: string, feedUrl: string | null): boolean => {
    if (subscribedDomains.has(domain)) return true;
    const root = getRegistrableDomain(domain);
    if (root && !MULTI_TENANT_ROOTS.has(root) && subscribedRoots.has(root)) return true;
    const fk = normalizeUrlKey(feedUrl);
    if (fk && subscribedFeedUrlKeys.has(fk)) return true;
    return false;
  };

  interface GroupedSite {
    domain: string;
    url: string;
    feedUrl: string | null;
    title: string | null;
    vouchers: Map<string, NeighborhoodVoucher>; // feedId -> voucher details
    totalCitations: number;
    edgeKinds: Set<string>;
    lastSeenAt: Date;
  }

  const grouped = new Map<string, GroupedSite>();
  for (const edge of edges) {
    const domain = normalizeSmallWebDomain(edge.targetDomain) || edge.targetDomain.toLowerCase();
    if (isAlreadySubscribed(domain, edge.targetFeedUrl)) continue;
    const edgeKind: 'blogroll' | 'outlink' = edge.edgeKind === 'blogroll' ? 'blogroll' : 'outlink';
    const voucher: NeighborhoodVoucher = {
      feedId: edge.sourceFeed.id,
      feedTitle: edge.sourceFeed.title,
      edgeKind,
      seenCount: edge.seenCount,
    };

    let group = grouped.get(domain);
    if (!group) {
      group = {
        domain,
        url: edge.targetUrl,
        feedUrl: edge.targetFeedUrl,
        title: edge.targetTitle,
        vouchers: new Map([[edge.sourceFeed.id, voucher]]),
        totalCitations: edge.seenCount,
        edgeKinds: new Set([edgeKind]),
        lastSeenAt: edge.lastSeenAt,
      };
      grouped.set(domain, group);
    } else {
      const existingVoucher = group.vouchers.get(edge.sourceFeed.id);
      if (!existingVoucher) {
        group.vouchers.set(edge.sourceFeed.id, voucher);
      } else {
        existingVoucher.seenCount += edge.seenCount;
        if (edgeKind === 'blogroll') existingVoucher.edgeKind = 'blogroll';
      }
      group.totalCitations += edge.seenCount;
      group.edgeKinds.add(edgeKind);
      if (!group.feedUrl && edge.targetFeedUrl) group.feedUrl = edge.targetFeedUrl;
      if (!group.title && edge.targetTitle) group.title = edge.targetTitle;
      if (edge.lastSeenAt > group.lastSeenAt) group.lastSeenAt = edge.lastSeenAt;
    }
  }

  if (grouped.size === 0) {
    return {
      ...emptyResult,
      crawledFeedCount: crawledFeedIds.size,
      lastMinedAt,
    };
  }

  const smallwebMap = await lookupSmallWebDomains(Array.from(grouped.keys()));
  const cleanQuery = (query || '').trim().toLowerCase();
  const queryTokens = cleanQuery.split(/\s+/).filter(Boolean);

  const sites: NeighborhoodSite[] = [];
  for (const g of grouped.values()) {
    const sw = smallwebMap.get(g.domain);
    const dir = findDirectoryEntryByDomain(g.url) || findDirectoryEntryByDomain(g.domain);
    const feedUrl = g.feedUrl || sw?.feedUrl || dir?.url || null;

    // Re-check after enriching feedUrl in case user subscribed via alternate feed host
    if (isAlreadySubscribed(g.domain, feedUrl)) continue;

    const title = dir?.title || sw?.title || g.title || cleanFallbackTitle(g.domain);
    const description = dir?.description || sw?.description || null;
    const vouchedBy = Array.from(g.vouchers.values()).sort(
      (a, b) => b.seenCount - a.seenCount || a.feedTitle.localeCompare(b.feedTitle)
    );

    if (queryTokens.length > 0) {
      const haystack = [
        g.domain,
        title,
        g.url,
        description || '',
        vouchedBy.map(v => v.feedTitle).join(' '),
        (dir?.topics || sw?.topics || []).join(' '),
      ]
        .join(' ')
        .toLowerCase();
      if (!queryTokens.every(tok => haystack.includes(tok))) continue;
    }

    sites.push({
      domain: g.domain,
      url: g.url,
      feedUrl,
      title,
      description,
      voucherCount: vouchedBy.length,
      totalCitations: g.totalCitations,
      vouchedBy,
      edgeKinds: Array.from(g.edgeKinds).sort(),
      inSmallWeb: Boolean(sw),
      isSubscribed: false,
      lastSeenAt: g.lastSeenAt.toISOString(),
    });
  }

  sites.sort(
    (a, b) =>
      b.voucherCount - a.voucherCount ||
      b.totalCitations - a.totalCitations ||
      Number(b.inSmallWeb) - Number(a.inSmallWeb) ||
      a.title.localeCompare(b.title) ||
      a.domain.localeCompare(b.domain)
  );

  const sliced = sites.slice(0, cappedLimit);
  const totalCitations = sliced.reduce((sum, s) => sum + s.totalCitations, 0);
  const edgeCount = sliced.reduce((sum, s) => sum + s.voucherCount, 0);
  const edgesTotal = sites.reduce((sum, s) => sum + s.voucherCount, 0);

  return {
    sites: sliced,
    totalCitations,
    edgeCount,
    edgesTotal,
    crawledFeedCount: crawledFeedIds.size,
    lastMinedAt,
  };
}

/**
 * Fast batch DB lookup mapping each requested domain -> list of subscribed feed titles
 * that link to or blogroll that domain.
 */
export async function lookupNeighborhoodVouchers(
  domains: string[],
  subscribedFeedIds: string[]
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (!domains.length || !subscribedFeedIds.length) return result;

  const normalizedInputs = new Set<string>();
  const queryDomains = new Set<string>();
  const aliasesByInput = new Map<string, string[]>();

  for (const raw of domains) {
    const norm = normalizeSmallWebDomain(raw);
    if (!norm) continue;
    normalizedInputs.add(norm);
    const aliases = new Set<string>([norm]);
    queryDomains.add(norm);

    const root = getRegistrableDomain(norm);
    if (root && !MULTI_TENANT_ROOTS.has(root)) {
      aliases.add(root);
      queryDomains.add(root);
    }

    const dir = findDirectoryEntryByDomain(norm);
    const dirDomain = dir ? normalizeSmallWebDomain(dir.siteUrl) : null;
    if (dirDomain) {
      aliases.add(dirDomain);
      queryDomains.add(dirDomain);
    }

    aliasesByInput.set(norm, Array.from(aliases));
  }

  if (normalizedInputs.size === 0) return result;

  const edges = await prisma.blogrollEdge.findMany({
    where: {
      sourceFeedId: { in: subscribedFeedIds },
      targetDomain: { in: Array.from(queryDomains) },
    },
    include: {
      sourceFeed: { select: { title: true } },
    },
  });

  const titlesByEdgeDomain = new Map<string, Set<string>>();
  for (const edge of edges) {
    const key = edge.targetDomain.toLowerCase();
    const set = titlesByEdgeDomain.get(key) || new Set<string>();
    set.add(edge.sourceFeed.title);
    titlesByEdgeDomain.set(key, set);
  }

  for (const norm of normalizedInputs) {
    const combined = new Set<string>();
    for (const alias of aliasesByInput.get(norm) || [norm]) {
      const hits = titlesByEdgeDomain.get(alias);
      if (hits) {
        for (const t of hits) combined.add(t);
      }
    }
    if (combined.size > 0) {
      result.set(
        norm,
        Array.from(combined).sort((a, b) => a.localeCompare(b))
      );
    }
  }

  return result;
}

export async function getBlogrollEdgeCount(): Promise<number> {
  try {
    return await prisma.blogrollEdge.count();
  } catch {
    return 0;
  }
}

export async function getNeighborhoodStats(): Promise<NeighborhoodStats> {
  try {
    const [totalEdges, distinctFeeds, latestEdge] = await Promise.all([
      prisma.blogrollEdge.count(),
      prisma.blogrollEdge.findMany({
        select: { sourceFeedId: true },
        distinct: ['sourceFeedId'],
      }),
      prisma.blogrollEdge.findFirst({
        orderBy: { lastSeenAt: 'desc' },
        select: { lastSeenAt: true },
      }),
    ]);
    return {
      totalEdges,
      crawledFeedCount: distinctFeeds.length,
      lastMinedAt: latestEdge ? latestEdge.lastSeenAt.toISOString() : null,
    };
  } catch {
    return { totalEdges: 0, crawledFeedCount: 0, lastMinedAt: null };
  }
}

let minerRunning = false;
let minerStopRequested = false;
let minerTimer: ReturnType<typeof setTimeout> | null = null;
const crawledFeedIdsThisProcess = new Set<string>();

export function stopBlogrollMiner(): void {
  minerStopRequested = true;
  if (minerTimer) {
    clearTimeout(minerTimer);
    minerTimer = null;
  }
}

function scheduleNextMinerRun(delayMs: number): void {
  if (minerStopRequested) return;
  minerTimer = setTimeout(() => {
    minerTimer = null;
    if (minerStopRequested) return;
    void runScheduledBlogrollPass();
  }, delayMs);
  minerTimer.unref?.();
}

async function runScheduledBlogrollPass(): Promise<void> {
  if (minerRunning || minerStopRequested) return;
  minerRunning = true;
  try {
    await mineOutlinksFromSubscribedArticles();
    if (minerStopRequested) return;

    // Politely crawl blogroll pages for at most 2 subscribed feeds per cycle
    const feeds = await prisma.feed.findMany({
      where: {
        ...NOT_CLIP_FEED,
        siteUrl: { not: null },
        subscriptions: { some: { user: { suspended: false } } },
      },
      select: { id: true, url: true, siteUrl: true, title: true },
      orderBy: { lastSuccessAt: 'desc' },
      take: 50,
    });

    const unvisited = feeds.filter(f => !crawledFeedIdsThisProcess.has(f.id));
    const batch = (unvisited.length > 0 ? unvisited : feeds).slice(
      0,
      MAX_BLOGROLL_CRAWL_FEEDS_PER_CYCLE
    );
    if (unvisited.length === 0) crawledFeedIdsThisProcess.clear();

    for (const feed of batch) {
      if (minerStopRequested) break;
      crawledFeedIdsThisProcess.add(feed.id);
      await crawlBlogrollPagesForFeed(feed).catch(() => undefined);
    }
  } catch (error) {
    console.warn('Blogroll miner pass warning:', error instanceof Error ? error.message : error);
  } finally {
    minerRunning = false;
    if (!minerStopRequested && env.NODE_ENV !== 'test' && !env.DEMO_MODE) {
      scheduleNextMinerRun(MINER_INTERVAL_MS);
    }
  }
}

/**
 * Schedule a light, non-blocking outlink + blogroll mining pass delayed 20s after boot.
 * Skipped in NODE_ENV === 'test' and DEMO_MODE.
 */
export function startBlogrollMiner(initialDelayMs = MINER_INITIAL_DELAY_MS): void {
  if (env.NODE_ENV === 'test' || env.DEMO_MODE) {
    return;
  }
  minerStopRequested = false;
  if (minerTimer || minerRunning) return;
  scheduleNextMinerRun(Math.max(0, initialDelayMs));
}
