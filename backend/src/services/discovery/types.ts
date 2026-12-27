import { prisma } from '../../config/database';
import { env } from '../../config/env';

export const USER_AGENT = 'ourss Feed Discovery/1.0';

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

export function normalizeUrlWithScheme(raw: string): string {
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function normalizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(normalizeUrlWithScheme(raw));
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function normalizeFeedUrlKey(raw: string | null | undefined): string | null {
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

export function prettifyDomainTitle(host: string): string {
  const stem = host.replace(/^www\./, '').split('.')[0] || host;
  return stem
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function isIgnoredDomain(host: string): boolean {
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

export interface UserSubLookup {
  byUrlKey: Map<string, { id: string; cadence: string; feedId: string }>;
  byHost: Map<string, { id: string; cadence: string; feedId: string }>;
  byFeedId: Map<string, { id: string; cadence: string; feedId: string }>;
}

export async function getUserSubscriptionLookup(userId: string): Promise<UserSubLookup> {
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

export function matchUserSub(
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

export function makeBaseCandidate(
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
