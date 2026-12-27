export const USER_AGENT = 'ourss Human Web/1.0';
export const KAGI_SMALLWEB_ATOM_URL = 'https://kagi.com/api/v1/smallweb/feed/';
export const UPSTREAM_TIMEOUT_MS = 4_500;
export const UPSTREAM_MAX_BYTES = 1024 * 1024;
export const SMALLWEB_ATOM_TIMEOUT_MS = 6_000;
export const SMALLWEB_ATOM_MAX_BYTES = 2 * 1024 * 1024;
export const SMALLWEB_ATOM_CACHE_TTL_MS = 30 * 60 * 1000;
export const READER_TIMEOUT_MS = 10_000;
export const READER_MAX_BYTES = 2 * 1024 * 1024;
export const RSS_SNIFF_TIMEOUT_MS = 3_000;
export const RSS_SNIFF_MAX_BYTES = 1024 * 1024;
export const META_DESC_TIMEOUT_MS = 1_800;
export const META_DESC_MAX_BYTES = 32 * 1024;
export const META_DESC_CACHE_TTL_MS = 60 * 60 * 1000;
export const META_DESC_CACHE_MAX_ENTRIES = 500;
export const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
export const SEARCH_CACHE_MAX_ENTRIES = 250;
export const RSS_YEAR_CACHE_TTL_MS = 60 * 60 * 1000;
export const RSS_YEAR_CACHE_MAX_ENTRIES = 250;
export const LOCAL_SMALLWEB_ATOM_POOL = 20;
export const LOCAL_SMALLWEB_DIR_POOL = 25;
export const LOCAL_NEIGHBORHOOD_POOL = 25;

export class ExternalArticleError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string,
    public readonly upstreamStatus?: number
  ) {
    super(message);
    this.name = 'ExternalArticleError';
  }
}

export type OpenWebSource =
  | 'all'
  | 'marginalia'
  | 'arena'
  | 'hn'
  | 'scholar'
  | 'smallweb'
  | 'neighborhood';

export interface ProvenanceBadge {
  kind:
    | 'smallweb'
    | 'blogroll'
    | 'footnote'
    | 'marginalia'
    | 'arena'
    | 'hn'
    | 'scholar'
    | 'rss'
    | 'craft';
  label: string;
  detail?: string;
}

export interface HumanWebArticle {
  id: string;
  url: string;
  domain: string;
  title: string;
  excerpt: string | null;
  author?: string | null;
  siteName: string;
  siteUrl: string;
  feedUrl: string | null;
  isSubscribed: boolean;
  publishedAt?: string | null;
  source: 'marginalia' | 'arena' | 'hn' | 'scholar' | 'smallweb' | 'blogroll';
  badges: ProvenanceBadge[];
  vouchedByFeeds?: string[];
  vouchedByMembers?: string[];
  discussionUrl?: string | null;
  isDomainCard?: boolean;
}

export interface HumanWebSourceStatus {
  source: string;
  label: string;
  status: 'ok' | 'empty' | 'unavailable';
  count: number;
  reason?: string;
}

export type OpenWebSourceStatus = HumanWebSourceStatus;

export interface OpenWebSearchResponse {
  query: string;
  source: string;
  articles: HumanWebArticle[];
  totalAvailable: number;
  sourcesChecked: HumanWebSourceStatus[];
  smallWebDomainCount: number;
  blogrollEdgeCount: number;
}

export type HumanWebSearchResponse = OpenWebSearchResponse;

export interface PageCraftMetrics {
  htmlBytes: number;
  scriptCount: number;
  trackerCount: number;
  hasRss: boolean;
  rssSinceYear: number | null;
}

export interface ExternalArticleReadResult {
  url: string;
  canonicalUrl: string;
  domain: string;
  title: string;
  byline: string | null;
  siteName: string;
  siteUrl: string;
  publishedAt: string | null;
  excerpt: string | null;
  imageUrl?: string | null;
  contentHtml: string;
  wordCount: number;
  readingMinutes: number;
  feedUrl: string | null;
  feedTitle: string | null;
  isSubscribed: boolean;
  isInteractiveApp?: boolean;
  craft: PageCraftMetrics;
  badges: ProvenanceBadge[];
}

export type ExternalArticleResult = ExternalArticleReadResult;

export interface RawOpenWebCandidate {
  url: string;
  domain: string;
  title: string;
  excerpt: string | null;
  author?: string | null;
  siteName: string | null;
  siteUrl: string;
  feedUrl: string | null;
  publishedAt?: string | null;
  source: HumanWebArticle['source'];
  badges: ProvenanceBadge[];
  vouchedByFeeds?: string[];
  vouchedByMembers?: string[];
  discussionUrl?: string | null;
  isDomainCard?: boolean;
  scholarCitations?: number;
}

export interface SmallWebAtomEntry {
  url: string;
  domain: string;
  title: string;
  excerpt: string | null;
  author: string | null;
  publishedAt: string | null;
}

export interface ProvenanceEnrichmentContext {
  query: string;
  smallwebByDomain: Map<string, { domain: string; feedUrl: string; title: string | null }>;
  vouchersByDomain: Map<string, string[]>;
  memberCitersByDomain: Map<string, { members: string[]; citedCount: number }>;
  subscribedDomains: Set<string>;
  subscribedFeedUrlKeys: Set<string>;
}

export interface ReadExternalArticleOptions {
  fallbackTitle?: string;
  fallbackExcerpt?: string;
}

export interface ExtractedReadableArticle {
  canonicalUrl: string;
  domain: string;
  title: string;
  byline: string | null;
  siteName: string;
  siteUrl: string;
  publishedAt: string | null;
  excerpt: string | null;
  imageUrl?: string | null;
  contentHtml: string;
  wordCount: number;
  readingMinutes: number;
  feedUrl: string | null;
  feedTitle: string | null;
  isInteractiveApp: boolean;
  craft: {
    htmlBytes: number;
    scriptCount: number;
    trackerCount: number;
    hasRss: boolean;
  };
}

/**
 * Deterministic SEO slop / content-farm / scraper blocklist.
 * Keeps open-web search focused on genuine human writing and primary sources.
 */
export const SLOP_DOMAINS = new Set([
  'pinterest.com',
  'pinterest.co.uk',
  'pinterest.ca',
  'pinterest.de',
  'pinterest.fr',
  'pinterest.jp',
  'pinterest.es',
  'pin.it',
  'quora.com',
  'wikihow.com',
  'ehow.com',
  'answers.com',
  'chegg.com',
  'coursehero.com',
  'brainly.com',
  'scribd.com',
  'slideshare.net',
  'buzzfeed.com',
  'boredpanda.com',
  'ranker.com',
  'listverse.com',
  'distractify.com',
  'screenrant.com',
  'gamerant.com',
  'cbr.com',
  'collider.com',
  'techradar.com',
  'tomsguide.com',
  'makeuseof.com',
  'lifewire.com',
  'howtogeek.com',
  'codegrepper.com',
  'copyprogramming.com',
  'bobbyhadz.com',
  'geeksforgeeks.org',
  'tutorialspoint.com',
  'javatpoint.com',
  'softonic.com',
  'uptodown.com',
  'businessinsider.com',
  'insider.com',
  'verywellmind.com',
  'verywellhealth.com',
  'healthline.com',
  'webmd.com',
  'forbesadvisor.com',
  'forbes-advisor.com',
]);

export const KNOWN_TRACKER_PATTERNS: Array<{ id: string; re: RegExp }> = [
  { id: 'googletagmanager.com', re: /\bgoogletagmanager\.com\b/i },
  { id: 'google-analytics.com', re: /\b(?:google-analytics|analytics\.google)\.com\b/i },
  { id: 'doubleclick.net', re: /\bdoubleclick\.net\b/i },
  { id: 'googlesyndication.com', re: /\bgooglesyndication\.com\b/i },
  { id: 'googleadservices.com', re: /\bgoogleadservices\.com\b/i },
  { id: 'facebook.net', re: /\b(?:connect\.facebook\.net|facebook\.com\/tr)\b/i },
  { id: 'hotjar.com', re: /\bhotjar\.com\b/i },
  { id: 'segment.com', re: /\b(?:cdn\.segment\.com|api\.segment\.io|segment\.io)\b/i },
  { id: 'intercom.io', re: /\b(?:widget\.intercom\.io|js\.intercomcdn\.com|intercom\.io)\b/i },
  { id: 'taboola.com', re: /\btaboola\.com\b/i },
  { id: 'outbrain.com', re: /\boutbrain\.com\b/i },
  { id: 'adnxs.com', re: /\badnxs\.com\b/i },
  { id: 'criteo.com', re: /\bcriteo\.(?:com|net)\b/i },
  { id: 'quantserve.com', re: /\bquantserve\.com\b/i },
  { id: 'scorecardresearch.com', re: /\bscorecardresearch\.com\b/i },
  { id: 'chartbeat.com', re: /\bchartbeat\.(?:com|net)\b/i },
  { id: 'mixpanel.com', re: /\bmixpanel\.com\b/i },
  { id: 'amplitude.com', re: /\bamplitude\.com\b/i },
  { id: 'fullstory.com', re: /\bfullstory\.com\b/i },
  { id: 'clarity.ms', re: /\bclarity\.ms\b/i },
  { id: 'ads-twitter.com', re: /\b(?:static\.ads-twitter\.com|analytics\.twitter\.com)\b/i },
  { id: 'analytics.tiktok.com', re: /\banalytics\.tiktok\.com\b/i },
  { id: 'snap.licdn.com', re: /\bsnap\.licdn\.com\b/i },
  { id: 'bat.bing.com', re: /\bbat\.bing\.com\b/i },
  { id: 'newrelic.com', re: /\b(?:js-agent\.newrelic\.com|nr-data\.net)\b/i },
  { id: 'optimizely.com', re: /\boptimizely\.com\b/i },
  { id: 'crazyegg.com', re: /\bcrazyegg\.com\b/i },
  { id: 'hubspot.com', re: /\b(?:js\.hs-scripts\.com|js\.hs-analytics\.net|hs-analytics\.net)\b/i },
  { id: 'amazon-adsystem.com', re: /\bamazon-adsystem\.com\b/i },
  { id: 'pubmatic.com', re: /\bpubmatic\.com\b/i },
  { id: 'rubiconproject.com', re: /\brubiconproject\.com\b/i },
  { id: 'openx.net', re: /\bopenx\.net\b/i },
  { id: 'omtrdc.net', re: /\b(?:omtrdc\.net|demdex\.net)\b/i },
  { id: 'addthis.com', re: /\b(?:addthis\.com|sharethis\.com)\b/i },
];

export const BADGE_ORDER: Record<ProvenanceBadge['kind'], number> = {
  smallweb: 1,
  blogroll: 2,
  footnote: 3,
  marginalia: 4,
  arena: 5,
  hn: 6,
  scholar: 7,
  craft: 8,
  rss: 9,
};

export const MULTI_TENANT_ROOTS = new Set([
  'github.io',
  'gitlab.io',
  'substack.com',
  'buttondown.com',
  'buttondown.email',
  'wordpress.com',
  'blogspot.com',
  'medium.com',
  'tumblr.com',
  'neocities.org',
  'bearblog.dev',
  'ghost.io',
  'beehiiv.com',
  'netlify.app',
  'vercel.app',
  'pages.dev',
  'micro.blog',
  'dreamwidth.org',
]);

export const QUERY_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'about',
  'how',
  'why',
  'what',
]);

export interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export const upstreamCache = new Map<string, CacheEntry<RawOpenWebCandidate[]>>();
export const rssSinceYearCache = new Map<string, CacheEntry<{ year: number | null; feedTitle: string | null }>>();
export const metaDescCache = new Map<string, CacheEntry<string | null>>();
let smallWebAtomCache: CacheEntry<SmallWebAtomEntry[]> | null = null;

export function getSmallWebAtomCache(): CacheEntry<SmallWebAtomEntry[]> | null {
  return smallWebAtomCache;
}

export function setSmallWebAtomCache(entry: CacheEntry<SmallWebAtomEntry[]> | null): void {
  smallWebAtomCache = entry;
}

export function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return undefined;
  }
  return hit.value;
}

export function setCached<T>(
  map: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number,
  maxSize: number
): void {
  if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function clearHumanWebCaches(): void {
  upstreamCache.clear();
  rssSinceYearCache.clear();
  metaDescCache.clear();
  smallWebAtomCache = null;
}
