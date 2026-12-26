import { NOT_CLIP_FEED } from '../utils/clipFeed';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { safeFetch } from '../utils/safeFetch';
import { fetchFeed } from './feedFetcher';
import { excludedUsers } from './moderationService';
import { getSetting } from './settingsService';
import {
  indieDirectory,
  findDirectoryEntryByDomain,
  searchIndieDirectory,
} from '../data/indieDirectory';
import {
  parseRichQuery,
  looksLikeBareDomain,
  looksLikeMastodonHandle,
  DiscoveryKeyword,
} from '../utils/queryParser';

const USER_AGENT = 'ourss Feed Discovery/1.0';

export interface CitedByEntry {
  userId: string;
  username: string;
  displayName: string | null;
}

export interface CommunityReader {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
}

export interface DiscoveryCandidate {
  id: string;
  title: string;
  url: string;
  feedUrl: string | null;
  siteUrl: string | null;
  description: string | null;
  imageUrl: string | null;
  source: 'platform' | 'site' | 'directory' | 'community' | 'footnote' | 'person' | 'web';
  platform?: string;
  topics?: string[];
  cadenceLabel: string | null;
  lastPostAt: string | null;
  subscriberCount?: number;
  subscribers?: CommunityReader[];
  citedCount?: number;
  citedBy?: CitedByEntry[];
  isSubscribed: boolean;
  subscriptionId: string | null;
  currentCadence: string | null;
  note?: string | null;
  verified?: boolean;
}

export interface FootnoteSource {
  id: string;
  url: string;
  feedUrl: string | null;
  title: string;
  description: string | null;
  siteUrl: string | null;
  imageUrl: string | null;
  sourceType: string;
  citedCount: number;
  citedBy: CitedByEntry[];
  sourceContext: string | null;
  sampleArticleId: string | null;
  cadenceLabel: string | null;
  lastPostAt: string | null;
  isSubscribed: boolean;
}

export interface FeedPreviewResult {
  url: string;
  feedId: string | null;
  title: string;
  description: string | null;
  siteUrl: string | null;
  imageUrl: string | null;
  postCount: number;
  cadenceLabel: string;
  lastPostAt: string | null;
  recentPosts: Array<{
    id?: string;
    title: string;
    url: string;
    publishedAt: string | null;
    excerpt: string;
  }>;
  communityReaders: CommunityReader[];
  isSubscribed: boolean;
  subscriptionId: string | null;
  currentCadence: string | null;
}

export interface DiscoveryResolution {
  query: string;
  mode: string;
  candidates: DiscoveryCandidate[];
  footnotes: FootnoteSource[];
  communityFeeds: DiscoveryCandidate[];
  platformResults: DiscoveryCandidate[];
  directoryResults: DiscoveryCandidate[];
}

export function stripHtmlToText(html: string | null | undefined): string {
  if (!html) return '';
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

function normalizeUrlWithScheme(raw: string): string {
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function normalizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(normalizeUrlWithScheme(raw));
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function normalizeFeedUrlKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(normalizeUrlWithScheme(raw));
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '') || '';
    return `${host}${pathname}${parsed.search}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase().replace(/\/+$/, '');
  }
}

function prettifyDomainTitle(host: string): string {
  const stem = host.replace(/^www\./, '').split('.')[0] || host;
  return stem
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function isIgnoredDomain(host: string): boolean {
  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.invalid') ||
    lower.endsWith('.example') ||
    lower.endsWith('.test') ||
    lower === 'example.com' ||
    lower === 'example.org' ||
    lower === 'example.net'
  ) {
    return true;
  }
  const selfHost = normalizeHost(env.BASE_URL);
  if (selfHost && lower === selfHost) return true;
  const frontendHost = env.FRONTEND_URL ? normalizeHost(env.FRONTEND_URL) : null;
  if (frontendHost && lower === frontendHost) return true;

  // Common boilerplate / non-feed asset hosts
  const noisyHosts = new Set([
    't.co',
    'bit.ly',
    'tinyurl.com',
    'goo.gl',
    'youtu.be',
    'facebook.com',
    'instagram.com',
    'linkedin.com',
    'x.com',
    'twitter.com',
    'amzn.to',
    'amazon.com',
    'en.wikipedia.org',
    'wikipedia.org',
    'wikimedia.org',
    'creativecommons.org',
    'w3.org',
    'schema.org',
    'fonts.googleapis.com',
    'cdn.jsdelivr.net',
    'unpkg.com',
    'imgur.com',
    'giphy.com',
  ]);
  if (noisyHosts.has(lower)) return true;
  if (/^(?:cdn|static|assets|images|img|media)\d*\./.test(lower)) return true;

  return false;
}

/**
 * Compute an honest, human-readable publishing cadence label from a list of post dates.
 */
export function computeCadenceLabel(dates: Array<Date | string | null | undefined>): string {
  const valid = dates
    .map(d => (d instanceof Date ? d : d ? new Date(d) : null))
    .filter((d): d is Date => d !== null && !Number.isNaN(d.getTime()))
    .sort((a, b) => b.getTime() - a.getTime());

  if (valid.length === 0) return 'new feed';

  const now = Date.now();
  const lastPost = valid[0];
  const ageDays = Math.max(0, (now - lastPost.getTime()) / 86_400_000);

  if (ageDays > 60) {
    if (ageDays >= 540) {
      const years = Math.max(1, Math.round(ageDays / 365));
      return `quiet · last post ${years}y ago`;
    }
    const months = Math.max(2, Math.round(ageDays / 30));
    return `quiet · last post ${months}mo ago`;
  }

  if (valid.length === 1) {
    return ageDays <= 14 ? 'new feed' : '~1 / month';
  }

  // Measure over recent up to 12 posts to reflect current rhythm
  const sample = valid.slice(0, 12);
  const newestMs = sample[0].getTime();
  const oldestMs = sample[sample.length - 1].getTime();
  const spanDays = Math.max(1, (newestMs - oldestMs) / 86_400_000);
  const intervals = sample.length - 1;
  const postsPerDay = intervals / spanDays;

  if (postsPerDay >= 0.85) {
    return `~${Math.max(1, Math.round(postsPerDay))} / day`;
  }
  const postsPerWeek = postsPerDay * 7;
  if (postsPerWeek >= 0.85) {
    return `~${Math.max(1, Math.round(postsPerWeek))} / week`;
  }
  const postsPerMonth = postsPerDay * 30;
  if (postsPerMonth >= 0.75) {
    return `~${Math.max(1, Math.round(postsPerMonth))} / month`;
  }
  return 'occasional';
}

/**
 * Batch-compute cadenceLabel & lastPostAt for a set of local feedIds without N+1 queries.
 */
export async function getFeedCadenceMap(
  feedIds: string[]
): Promise<Map<string, { cadenceLabel: string; lastPostAt: Date | null }>> {
  const result = new Map<string, { cadenceLabel: string; lastPostAt: Date | null }>();
  if (feedIds.length === 0) return result;

  const articles = await prisma.article.findMany({
    where: { feedId: { in: feedIds } },
    select: { feedId: true, publishedAt: true, createdAt: true },
    orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
    take: Math.min(2000, feedIds.length * 15),
  });

  const grouped = new Map<string, Date[]>();
  for (const a of articles) {
    const dt = a.publishedAt ?? a.createdAt;
    const list = grouped.get(a.feedId) || [];
    if (list.length < 12) {
      list.push(dt);
      grouped.set(a.feedId, list);
    }
  }

  for (const feedId of feedIds) {
    const dates = grouped.get(feedId) || [];
    dates.sort((a, b) => b.getTime() - a.getTime());
    result.set(feedId, {
      cadenceLabel: computeCadenceLabel(dates),
      lastPostAt: dates[0] ?? null,
    });
  }

  return result;
}

interface UserSubLookup {
  byUrlKey: Map<string, { id: string; cadence: string; feedId: string }>;
  byHost: Map<string, { id: string; cadence: string; feedId: string }>;
  byFeedId: Map<string, { id: string; cadence: string; feedId: string }>;
}

async function getUserSubscriptionLookup(userId: string): Promise<UserSubLookup> {
  const subs = await prisma.subscription.findMany({
    where: { userId },
    include: { feed: { select: { id: true, url: true, siteUrl: true } } },
  });

  const byUrlKey = new Map<string, { id: string; cadence: string; feedId: string }>();
  const byHost = new Map<string, { id: string; cadence: string; feedId: string }>();
  const byFeedId = new Map<string, { id: string; cadence: string; feedId: string }>();

  for (const sub of subs) {
    const entry = { id: sub.id, cadence: sub.cadence, feedId: sub.feedId };
    byFeedId.set(sub.feedId, entry);
    const urlKey = normalizeFeedUrlKey(sub.feed.url);
    if (urlKey) byUrlKey.set(urlKey, entry);
    const siteHost = normalizeHost(sub.feed.siteUrl);
    if (siteHost && !siteHost.endsWith('.invalid')) byHost.set(siteHost, entry);
    const feedHost = normalizeHost(sub.feed.url);
    if (feedHost && !feedHost.endsWith('.invalid')) byHost.set(feedHost, entry);
  }

  return { byUrlKey, byHost, byFeedId };
}

function matchUserSub(
  lookup: UserSubLookup,
  feedUrl?: string | null,
  siteUrl?: string | null,
  feedId?: string | null
): { isSubscribed: boolean; subscriptionId: string | null; currentCadence: string | null } {
  if (feedId && lookup.byFeedId.has(feedId)) {
    const s = lookup.byFeedId.get(feedId)!;
    return { isSubscribed: true, subscriptionId: s.id, currentCadence: s.cadence };
  }
  const urlKey = normalizeFeedUrlKey(feedUrl);
  if (urlKey && lookup.byUrlKey.has(urlKey)) {
    const s = lookup.byUrlKey.get(urlKey)!;
    return { isSubscribed: true, subscriptionId: s.id, currentCadence: s.cadence };
  }
  const siteHost = normalizeHost(siteUrl);
  if (siteHost && lookup.byHost.has(siteHost)) {
    const s = lookup.byHost.get(siteHost)!;
    return { isSubscribed: true, subscriptionId: s.id, currentCadence: s.cadence };
  }
  return { isSubscribed: false, subscriptionId: null, currentCadence: null };
}

function makeBaseCandidate(
  partial: Omit<DiscoveryCandidate, 'isSubscribed' | 'subscriptionId' | 'currentCadence'> & {
    isSubscribed?: boolean;
    subscriptionId?: string | null;
    currentCadence?: string | null;
  }
): DiscoveryCandidate {
  return {
    isSubscribed: false,
    subscriptionId: null,
    currentCadence: null,
    ...partial,
  };
}

/**
 * Resolve platform-specific prefixes (youtube, mastodon, bluesky, podcast, reddit,
 * substack, github, arxiv, news, web) into native RSS/Atom feed candidates.
 * Every outbound HTTP call goes strictly through safeFetch.
 */
export async function resolvePlatformFeed(
  prefix: string,
  rawValue: string
): Promise<DiscoveryCandidate[]> {
  const key = prefix.trim().toLowerCase();
  const value = rawValue.trim();
  if (!value) return [];

  switch (key) {
    case 'youtube': {
      // Handle full URLs, channel IDs (UC...), or @handles
      let cleaned = value;
      const channelUrlMatch = /youtube\.com\/channel\/(UC[\w-]{10,})/i.exec(cleaned);
      if (channelUrlMatch) cleaned = channelUrlMatch[1];
      const handleUrlMatch = /youtube\.com\/(@[\w.-]+)/i.exec(cleaned);
      if (handleUrlMatch) cleaned = handleUrlMatch[1];

      if (/^UC[\w-]{16,}$/.test(cleaned)) {
        const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(cleaned)}`;
        return [
          makeBaseCandidate({
            id: `youtube:${cleaned}`,
            title: `YouTube channel (${cleaned})`,
            url: feedUrl,
            feedUrl,
            siteUrl: `https://www.youtube.com/channel/${encodeURIComponent(cleaned)}`,
            description: 'Native YouTube Atom video feed',
            imageUrl: null,
            source: 'platform',
            platform: 'youtube',
            cadenceLabel: null,
            lastPostAt: null,
            verified: true,
          }),
        ];
      }

      const handle = cleaned.startsWith('@') ? cleaned : `@${cleaned}`;
      const channelPageUrl = `https://www.youtube.com/${encodeURIComponent(handle).replace(/^%40/, '@')}`;
      try {
        const res = await safeFetch(channelPageUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
          timeoutMs: 8000,
          maxBytes: 2 * 1024 * 1024,
        });
        if (res.ok) {
          const html = await res.text();
          const rssMatch = /https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[\w-]+)/i.exec(html);
          const idMatch =
            rssMatch ||
            /"channelId"\s*:\s*"(UC[\w-]+)"/i.exec(html) ||
            /"externalId"\s*:\s*"(UC[\w-]+)"/i.exec(html) ||
            /\/channel\/(UC[\w-]{16,})/i.exec(html);

          const titleMatch =
            /<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i.exec(html) ||
            /<title>([^<]+)<\/title>/i.exec(html);
          const resolvedTitle = (titleMatch?.[1] || handle).replace(/\s*-\s*YouTube\s*$/i, '').trim();

          if (idMatch?.[1]) {
            const channelId = idMatch[1];
            const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
            return [
              makeBaseCandidate({
                id: `youtube:${channelId}`,
                title: resolvedTitle || handle,
                url: feedUrl,
                feedUrl,
                siteUrl: channelPageUrl,
                description: `YouTube videos feed for ${handle}`,
                imageUrl: null,
                source: 'platform',
                platform: 'youtube',
                cadenceLabel: null,
                lastPostAt: null,
                verified: true,
              }),
            ];
          }
        }
      } catch {
        // Offline or network-blocked — return graceful hint candidate below
      }

      return [
        makeBaseCandidate({
          id: `youtube:${handle}`,
          title: `YouTube: ${handle}`,
          url: channelPageUrl,
          feedUrl: null,
          siteUrl: channelPageUrl,
          description: 'Could not look up channel ID right now. Paste a UC… channel ID (youtube:UC…) or retry when online.',
          imageUrl: null,
          source: 'platform',
          platform: 'youtube',
          cadenceLabel: null,
          lastPostAt: null,
          note: 'Channel ID lookup requires reaching youtube.com, or pass youtube:UC<channelId> directly.',
          verified: false,
        }),
      ];
    }

    case 'mastodon': {
      let cleaned = value.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
      let user = '';
      let host = '';

      if (cleaned.includes('/@')) {
        const [h, rest] = cleaned.split('/@');
        host = h.trim().toLowerCase();
        user = rest.split('/')[0].replace(/\.rss$/i, '').trim();
      } else {
        const stripped = cleaned.replace(/^@/, '');
        const parts = stripped.split('@');
        if (parts.length === 2) {
          user = parts[0].trim();
          host = parts[1].trim().toLowerCase();
        }
      }

      if (!user || !host || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) || !/^[a-z0-9_.-]+$/i.test(user)) {
        return [];
      }

      const feedUrl = `https://${host}/@${user}.rss`;
      const siteUrl = `https://${host}/@${user}`;
      return [
        makeBaseCandidate({
          id: `mastodon:${user}@${host}`,
          title: `@${user}@${host}`,
          url: feedUrl,
          feedUrl,
          siteUrl,
          description: `Native Mastodon RSS feed for @${user} on ${host}`,
          imageUrl: null,
          source: 'platform',
          platform: 'mastodon',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'bluesky': {
      let handle = value
        .replace(/^https?:\/\/bsky\.app\/profile\//i, '')
        .replace(/^@/, '')
        .replace(/\/.*$/, '')
        .trim()
        .toLowerCase();
      if (!handle) return [];
      if (!handle.includes('.') && !handle.startsWith('did:')) {
        handle = `${handle}.bsky.social`;
      }
      const feedUrl = `https://bsky.app/profile/${encodeURIComponent(handle)}/rss`;
      const siteUrl = `https://bsky.app/profile/${encodeURIComponent(handle)}`;
      return [
        makeBaseCandidate({
          id: `bluesky:${handle}`,
          title: `@${handle} on Bluesky`,
          url: feedUrl,
          feedUrl,
          siteUrl,
          description: `Native Bluesky RSS feed for @${handle}`,
          imageUrl: null,
          source: 'platform',
          platform: 'bluesky',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'reddit': {
      const sub = value
        .replace(/^https?:\/\/(?:www\.|old\.)?reddit\.com\/r\//i, '')
        .replace(/^\/?r\//i, '')
        .replace(/\/.*$/, '')
        .replace(/[^a-zA-Z0-9_]/g, '');
      if (!sub) return [];
      const feedUrl = `https://www.reddit.com/r/${sub}/.rss`;
      const siteUrl = `https://www.reddit.com/r/${sub}/`;
      return [
        makeBaseCandidate({
          id: `reddit:${sub.toLowerCase()}`,
          title: `r/${sub}`,
          url: feedUrl,
          feedUrl,
          siteUrl,
          description: `Reddit RSS feed for r/${sub}`,
          imageUrl: null,
          source: 'platform',
          platform: 'reddit',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'substack': {
      const slug = value
        .replace(/^https?:\/\//i, '')
        .replace(/\.substack\.com.*$/i, '')
        .replace(/^@/, '')
        .replace(/[^a-zA-Z0-9-]/g, '')
        .toLowerCase();
      if (!slug) return [];
      const feedUrl = `https://${slug}.substack.com/feed`;
      const siteUrl = `https://${slug}.substack.com/`;
      return [
        makeBaseCandidate({
          id: `substack:${slug}`,
          title: `${slug} (Substack)`,
          url: feedUrl,
          feedUrl,
          siteUrl,
          description: `Substack RSS newsletter feed for ${slug}.substack.com`,
          imageUrl: null,
          source: 'platform',
          platform: 'substack',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'github': {
      const cleaned = value
        .replace(/^https?:\/\/github\.com\//i, '')
        .replace(/^\/+|\/+$/g, '');
      const parts = cleaned.split('/').filter(Boolean);
      if (parts.length === 0) return [];

      if (parts.length === 1) {
        const owner = parts[0].replace(/[^a-zA-Z0-9-]/g, '');
        if (!owner) return [];
        const feedUrl = `https://github.com/${owner}.atom`;
        return [
          makeBaseCandidate({
            id: `github:${owner}`,
            title: `${owner} on GitHub`,
            url: feedUrl,
            feedUrl,
            siteUrl: `https://github.com/${owner}`,
            description: `Public GitHub activity Atom feed for ${owner}`,
            imageUrl: null,
            source: 'platform',
            platform: 'github',
            cadenceLabel: null,
            lastPostAt: null,
            verified: true,
          }),
        ];
      }

      const owner = parts[0].replace(/[^a-zA-Z0-9-]/g, '');
      const repo = parts[1].replace(/[^a-zA-Z0-9_.-]/g, '');
      if (!owner || !repo) return [];

      const releasesUrl = `https://github.com/${owner}/${repo}/releases.atom`;
      const commitsUrl = `https://github.com/${owner}/${repo}/commits.atom`;
      return [
        makeBaseCandidate({
          id: `github:${owner}/${repo}:releases`,
          title: `${owner}/${repo} — Releases`,
          url: releasesUrl,
          feedUrl: releasesUrl,
          siteUrl: `https://github.com/${owner}/${repo}/releases`,
          description: `GitHub Releases Atom feed for ${owner}/${repo}`,
          imageUrl: null,
          source: 'platform',
          platform: 'github',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
        makeBaseCandidate({
          id: `github:${owner}/${repo}:commits`,
          title: `${owner}/${repo} — Commits`,
          url: commitsUrl,
          feedUrl: commitsUrl,
          siteUrl: `https://github.com/${owner}/${repo}/commits`,
          description: `GitHub Commits Atom feed for ${owner}/${repo}`,
          imageUrl: null,
          source: 'platform',
          platform: 'github',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'arxiv': {
      const encoded = encodeURIComponent(value);
      const feedUrl = `https://export.arxiv.org/api/query?search_query=all:${encoded}&sortBy=submittedDate&sortOrder=descending&max_results=20`;
      return [
        makeBaseCandidate({
          id: `arxiv:${value.toLowerCase()}`,
          title: `arXiv papers: ${value}`,
          url: feedUrl,
          feedUrl,
          siteUrl: `https://arxiv.org/search/?query=${encoded}&searchtype=all`,
          description: `Live arXiv Atom search feed for “${value}” sorted by newest submissions`,
          imageUrl: null,
          source: 'platform',
          platform: 'arxiv',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'news': {
      const encoded = encodeURIComponent(value);
      const feedUrl = `https://news.google.com/rss/search?q=${encoded}&hl=en-US&gl=US&ceid=US:en`;
      return [
        makeBaseCandidate({
          id: `news:${value.toLowerCase()}`,
          title: `News watch: ${value}`,
          url: feedUrl,
          feedUrl,
          siteUrl: `https://news.google.com/search?q=${encoded}`,
          description: `Google News RSS topic watch for “${value}”`,
          imageUrl: null,
          source: 'platform',
          platform: 'news',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'podcast': {
      const encoded = encodeURIComponent(value);
      const apiUrl = `https://itunes.apple.com/search?media=podcast&limit=8&term=${encoded}`;
      try {
        const res = await safeFetch(apiUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          timeoutMs: 8000,
          maxBytes: 1024 * 1024,
        });
        if (res.ok) {
          const data = JSON.parse(await res.text()) as {
            results?: Array<{
              collectionId?: number;
              collectionName?: string;
              trackName?: string;
              artistName?: string;
              feedUrl?: string;
              collectionViewUrl?: string;
              artworkUrl600?: string;
              artworkUrl100?: string;
              primaryGenreName?: string;
            }>;
          };
          const items = (data.results || []).filter(r => Boolean(r.feedUrl));
          return items.map(item =>
            makeBaseCandidate({
              id: `podcast:${item.collectionId || item.feedUrl}`,
              title: item.collectionName || item.trackName || value,
              url: item.feedUrl!,
              feedUrl: item.feedUrl!,
              siteUrl: item.collectionViewUrl || null,
              description: [item.artistName ? `Podcast by ${item.artistName}` : 'Podcast', item.primaryGenreName]
                .filter(Boolean)
                .join(' · '),
              imageUrl: item.artworkUrl600 || item.artworkUrl100 || null,
              source: 'platform',
              platform: 'podcast',
              topics: item.primaryGenreName ? [item.primaryGenreName.toLowerCase()] : ['podcast'],
              cadenceLabel: null,
              lastPostAt: null,
              verified: true,
            })
          );
        }
      } catch {
        // Offline or rate-limited: fail gracefully without 500
      }
      return [];
    }

    case 'web': {
      const encoded = encodeURIComponent(value);
      const searxBase =
        process.env.SEARXNG_URL?.trim() ||
        (await getSetting('searxng_url'))?.trim() ||
        (await getSetting('SEARXNG_URL'))?.trim() ||
        '';

      const results: DiscoveryCandidate[] = [];
      if (searxBase && /^https?:\/\//i.test(searxBase)) {
        const cleanBase = searxBase.replace(/\/+$/, '');
        const feedUrl = `${cleanBase}/search?q=${encoded}&format=rss`;
        results.push(
          makeBaseCandidate({
            id: `web:searxng:${value.toLowerCase()}`,
            title: `Web search watch: ${value}`,
            url: feedUrl,
            feedUrl,
            siteUrl: `${cleanBase}/search?q=${encoded}`,
            description: `Self-hosted SearXNG RSS watch for “${value}”`,
            imageUrl: null,
            source: 'web',
            platform: 'web',
            cadenceLabel: null,
            lastPostAt: null,
            verified: true,
          })
        );
      }

      const newsUrl = `https://news.google.com/rss/search?q=${encoded}&hl=en-US&gl=US&ceid=US:en`;
      const arxivUrl = `https://export.arxiv.org/api/query?search_query=all:${encoded}&sortBy=submittedDate&sortOrder=descending&max_results=20`;
      const hintNote = searxBase
        ? null
        : 'Using open RSS watches (Google News + arXiv). Admins can set SEARXNG_URL in Settings to enable self-hosted full-web RSS watches.';

      results.push(
        makeBaseCandidate({
          id: `web:news:${value.toLowerCase()}`,
          title: `News watch: ${value}`,
          url: newsUrl,
          feedUrl: newsUrl,
          siteUrl: `https://news.google.com/search?q=${encoded}`,
          description: `Open-web news RSS feed for “${value}”`,
          imageUrl: null,
          source: 'web',
          platform: 'news',
          cadenceLabel: null,
          lastPostAt: null,
          note: hintNote,
          verified: true,
        }),
        makeBaseCandidate({
          id: `web:arxiv:${value.toLowerCase()}`,
          title: `arXiv research watch: ${value}`,
          url: arxivUrl,
          feedUrl: arxivUrl,
          siteUrl: `https://arxiv.org/search/?query=${encoded}&searchtype=all`,
          description: `Open-web arXiv Atom feed for “${value}”`,
          imageUrl: null,
          source: 'web',
          platform: 'arxiv',
          cadenceLabel: null,
          lastPostAt: null,
          note: hintNote,
          verified: true,
        })
      );

      return results;
    }

    default:
      return [];
  }
}

/**
 * Fetch a site's HTML via safeFetch, extract <link rel="alternate"> RSS/Atom/JSON Feed URLs,
 * and probe common feed paths if none are declared in HTML.
 */
export async function sniffSiteFeeds(rawDomainOrUrl: string): Promise<DiscoveryCandidate[]> {
  const normalized = normalizeUrlWithScheme(rawDomainOrUrl);
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(normalized);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return [];
  } catch {
    return [];
  }

  const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  const directoryMatch = findDirectoryEntryByDomain(normalized);
  const discovered: DiscoveryCandidate[] = [];
  const seenFeedKeys = new Set<string>();

  const addDiscovered = (feedUrl: string, title?: string, description?: string | null) => {
    const key = normalizeFeedUrlKey(feedUrl);
    if (!key || seenFeedKeys.has(key)) return;
    seenFeedKeys.add(key);
    discovered.push(
      makeBaseCandidate({
        id: `site:${key}`,
        title: title || directoryMatch?.title || prettifyDomainTitle(host),
        url: feedUrl,
        feedUrl,
        siteUrl: `${parsedUrl.protocol}//${parsedUrl.host}`,
        description: description ?? directoryMatch?.description ?? `Feed discovered on ${host}`,
        imageUrl: null,
        source: 'site',
        topics: directoryMatch?.topics,
        cadenceLabel: directoryMatch?.cadenceLabel ?? null,
        lastPostAt: null,
        verified: true,
      })
    );
  };

  let pageTitle: string | undefined;
  let pageDesc: string | null = null;

  try {
    const response = await safeFetch(parsedUrl.toString(), {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html, application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, */*;q=0.8',
      },
      timeoutMs: 8000,
      maxBytes: 1.5 * 1024 * 1024,
    });

    if (response.ok) {
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const body = await response.text();

      // If the URL itself is already an RSS/Atom/JSON feed, return it directly
      if (
        contentType.includes('rss') ||
        contentType.includes('atom') ||
        contentType.includes('feed+json') ||
        contentType.includes('xml') ||
        /^\s*(?:<\?xml\b|<rss\b|<feed\b|<rdf:RDF\b)/i.test(body.slice(0, 500))
      ) {
        const xmlTitle = /<title[^>]*>(?:<!\[CDATA\[)?([^<\]]+)(?:\]\]>)?<\/title>/i.exec(body.slice(0, 4000))?.[1]?.trim();
        addDiscovered(parsedUrl.toString(), xmlTitle || directoryMatch?.title || prettifyDomainTitle(host));
        return discovered;
      }

      // Extract page title and meta description
      pageTitle = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(body)?.[1]?.replace(/\s+/g, ' ').trim();
      const metaDesc =
        /<meta\b[^>]{1,500}\bname=["']description["'][^>]{0,500}\bcontent=["']([^"']{1,400})["']/i.exec(body)?.[1] ||
        /<meta\b[^>]{1,500}\bcontent=["']([^"']{1,400})["'][^>]{0,500}\bname=["']description["']/i.exec(body)?.[1];
      if (metaDesc) pageDesc = stripHtmlToText(metaDesc);

      // Bounded linear-time <link> tag scan (no ReDoS)
      const tagRegex = /<link\b[^>]{1,2048}>/gi;
      let match: RegExpExecArray | null;
      while ((match = tagRegex.exec(body)) !== null && discovered.length < 8) {
        const tag = match[0];
        const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
        const relVal = (relMatch?.[1] || relMatch?.[2] || '').toLowerCase();
        if (!relVal.split(/\s+/).includes('alternate')) continue;

        const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
        const typeVal = (typeMatch?.[1] || typeMatch?.[2] || '').toLowerCase().trim();
        if (
          typeVal !== 'application/rss+xml' &&
          typeVal !== 'application/atom+xml' &&
          typeVal !== 'application/feed+json'
        ) {
          continue;
        }

        const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
        const rawHref = hrefMatch?.[1] || hrefMatch?.[2];
        if (!rawHref) continue;

        const titleMatch = /\btitle\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
        const linkTitle = (titleMatch?.[1] || titleMatch?.[2] || '').trim();

        try {
          const resolved = new URL(rawHref, parsedUrl);
          if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
          const displayTitle =
            linkTitle && !/^(?:rss|atom|feed|rss feed|atom feed|json feed)$/i.test(linkTitle)
              ? linkTitle
              : pageTitle || directoryMatch?.title || prettifyDomainTitle(host);
          addDiscovered(resolved.toString(), displayTitle, pageDesc);
        } catch {
          continue;
        }
      }
    }
  } catch {
    // HTML fetch failed; try probes or directory fallback
  }

  // Probe common feed paths if HTML had no <link rel="alternate"> tags
  if (discovered.length === 0) {
    const origin = `${parsedUrl.protocol}//${parsedUrl.host}`;
    const probePaths = ['/feed', '/rss.xml', '/atom.xml', '/index.xml', '/feed.xml'];
    const checks = await Promise.allSettled(
      probePaths.map(async probePath => {
        const candidateUrl = `${origin}${probePath}`;
        const res = await safeFetch(candidateUrl, {
          method: 'HEAD',
          headers: { 'User-Agent': USER_AGENT },
          timeoutMs: 4000,
        });
        if (!res.ok) return null;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('xml') || ct.includes('rss') || ct.includes('atom') || ct.includes('feed+json')) {
          return candidateUrl;
        }
        return null;
      })
    );
    for (const check of checks) {
      if (check.status === 'fulfilled' && check.value) {
        addDiscovered(check.value, pageTitle || directoryMatch?.title || prettifyDomainTitle(host), pageDesc);
      }
    }
  }

  // Offline / known-indie fallback from curated directory
  if (discovered.length === 0 && directoryMatch) {
    addDiscovered(directoryMatch.url, directoryMatch.title, directoryMatch.description);
  }

  return discovered;
}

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

function footnoteToCandidate(fn: FootnoteSource, subLookup: UserSubLookup): DiscoveryCandidate {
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
