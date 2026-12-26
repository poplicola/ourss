import crypto from 'node:crypto';
import Parser from 'rss-parser';
import sanitizeHtml from 'sanitize-html';
import { NOT_CLIP_FEED } from '../utils/clipFeed';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { safeFetch } from '../utils/safeFetch';
import {
  indieDirectory,
  getRegistrableDomain,
  IndieDirectoryEntry,
} from '../data/indieDirectory';
import {
  extractCommunityFootnotes,
  stripHtmlToText,
} from './discoveryService';
import {
  getSmallWebDomainCount,
  lookupSmallWebDomains,
  normalizeSmallWebDomain,
  searchSmallWebDomains,
} from './smallwebService';
import {
  getBlogrollEdgeCount,
  getNeighborhoodForUser,
  lookupNeighborhoodVouchers,
} from './blogrollService';

const USER_AGENT = 'ourss Human Web/1.0';
const KAGI_SMALLWEB_ATOM_URL = 'https://kagi.com/api/v1/smallweb/feed/';
const UPSTREAM_TIMEOUT_MS = 4_500;
const UPSTREAM_MAX_BYTES = 1024 * 1024;
const SMALLWEB_ATOM_TIMEOUT_MS = 6_000;
const SMALLWEB_ATOM_MAX_BYTES = 2 * 1024 * 1024;
const SMALLWEB_ATOM_CACHE_TTL_MS = 30 * 60 * 1000;
const READER_TIMEOUT_MS = 10_000;
const READER_MAX_BYTES = 2 * 1024 * 1024;
const RSS_SNIFF_TIMEOUT_MS = 3_000;
const RSS_SNIFF_MAX_BYTES = 1024 * 1024;
const META_DESC_TIMEOUT_MS = 1_800;
const META_DESC_MAX_BYTES = 32 * 1024;
const META_DESC_CACHE_TTL_MS = 60 * 60 * 1000;
const META_DESC_CACHE_MAX_ENTRIES = 500;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX_ENTRIES = 250;
const RSS_YEAR_CACHE_TTL_MS = 60 * 60 * 1000;
const RSS_YEAR_CACHE_MAX_ENTRIES = 250;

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

const rssParser = new Parser({
  timeout: RSS_SNIFF_TIMEOUT_MS,
  headers: { 'User-Agent': USER_AGENT },
});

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

/**
 * Deterministic SEO slop / content-farm / scraper blocklist.
 * Keeps open-web search focused on genuine human writing and primary sources.
 */
const SLOP_DOMAINS = new Set([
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

const KNOWN_TRACKER_PATTERNS: Array<{ id: string; re: RegExp }> = [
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

const BADGE_ORDER: Record<ProvenanceBadge['kind'], number> = {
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

const MULTI_TENANT_ROOTS = new Set([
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

// Exact-host lookup table over indieDirectory (never strips subdomains or falls back to apex)
const EXACT_DIRECTORY_BY_HOST = (() => {
  const map = new Map<string, IndieDirectoryEntry>();
  for (const entry of indieDirectory) {
    const siteHost = normalizeSmallWebDomain(entry.siteUrl);
    if (siteHost && !map.has(siteHost)) map.set(siteHost, entry);
    const feedHost = normalizeSmallWebDomain(entry.url);
    if (feedHost && !map.has(feedHost)) map.set(feedHost, entry);
  }
  return map;
})();

function findExactDirectoryEntry(domainOrUrl: string): IndieDirectoryEntry | undefined {
  const host = normalizeSmallWebDomain(domainOrUrl);
  return host ? EXACT_DIRECTORY_BY_HOST.get(host) : undefined;
}

interface RawOpenWebCandidate {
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

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const upstreamCache = new Map<string, CacheEntry<RawOpenWebCandidate[]>>();
const rssSinceYearCache = new Map<string, CacheEntry<{ year: number | null; feedTitle: string | null }>>();
const metaDescCache = new Map<string, CacheEntry<string | null>>();
let smallWebAtomCache: CacheEntry<SmallWebAtomEntry[]> | null = null;

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return undefined;
  }
  return hit.value;
}

function setCached<T>(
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

export function isSlopUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    const withScheme = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
    parsed = new URL(withScheme);
  } catch {
    return true;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  if (!host) return true;

  if (SLOP_DOMAINS.has(host)) return true;
  const root = getRegistrableDomain(host);
  if (root && SLOP_DOMAINS.has(root)) return true;

  // Path-specific SEO slop farms (e.g. forbes.com/advisor, cnet.com/download)
  if (host === 'forbes.com' && /^\/advisor(?:\/|$)/i.test(parsed.pathname)) return true;
  if (host === 'cnet.com' && /^\/(?:download|deals|tech\/services-and-software)(?:\/|$)/i.test(parsed.pathname)) {
    return true;
  }
  if (host === 'zdnet.com' && /^\/(?:home-and-office\/|article\/best-)/i.test(parsed.pathname)) {
    return true;
  }

  return false;
}

export function canonicalizeArticleUrl(rawUrl: string): string {
  try {
    const withScheme = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
    const parsed = new URL(withScheme);
    parsed.hash = '';
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (/^(?:utm_[a-z0-9_-]*|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|igshid)$/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    const search = parsed.searchParams.toString();
    return `${host}${pathname}${search ? `?${search}` : ''}`.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, '');
  }
}

function stableArticleId(canonicalKey: string): string {
  return `hw_${crypto.createHash('sha1').update(canonicalKey).digest('hex').slice(0, 16)}`;
}

export function formatBlogrollVoucherLabel(feedNames: string[]): string {
  const clean = Array.from(new Set(feedNames.map(n => n.trim()).filter(Boolean)));
  if (clean.length === 0) return 'Linked by feeds you follow';
  if (clean.length === 1) return `Linked by ${clean[0]}`;
  if (clean.length === 2) return `Linked by ${clean[0]}, ${clean[1]}`;
  return `Linked by ${clean[0]}, ${clean[1]} +${clean.length - 2} more`;
}

function safeIsoDate(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getUTCFullYear();
  if (year < 1990 || year > 2100) return null;
  return d.toISOString();
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&#8217;|&rsquo;/gi, '’')
    .replace(/&#8216;|&lsquo;/gi, '‘')
    .replace(/&#8220;|&ldquo;/gi, '“')
    .replace(/&#8221;|&rdquo;/gi, '”')
    .replace(/&#8212;|&mdash;/gi, '—')
    .replace(/&#8211;|&ndash;/gi, '–')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function sortAndDedupeBadges(badges: ProvenanceBadge[]): ProvenanceBadge[] {
  const byKind = new Map<ProvenanceBadge['kind'], ProvenanceBadge>();
  for (const badge of badges) {
    const existing = byKind.get(badge.kind);
    if (!existing) {
      byKind.set(badge.kind, { ...badge });
    } else if (badge.kind === 'smallweb') {
      // Preserve richer live-essay receipt over generic directory label
      if (badge.label.includes('Essay') && !existing.label.includes('Essay')) {
        byKind.set(badge.kind, { ...badge });
      } else if (!existing.detail && badge.detail) {
        byKind.set(badge.kind, { ...existing, detail: badge.detail });
      }
    } else if (badge.kind === 'blogroll') {
      // Prefer the more complete merged voucher list
      if (
        badge.label.length > existing.label.length ||
        (badge.detail && (!existing.detail || badge.detail.length > existing.detail.length))
      ) {
        byKind.set(badge.kind, { ...badge });
      }
    } else if (!existing.detail && badge.detail) {
      byKind.set(badge.kind, { ...badge });
    }
  }
  return Array.from(byKind.values()).sort(
    (a, b) => (BADGE_ORDER[a.kind] ?? 99) - (BADGE_ORDER[b.kind] ?? 99)
  );
}

// ── Open-web upstream adapters (all strictly via safeFetch, 4500ms timeout) ──

export async function fetchMarginaliaCandidates(query: string): Promise<RawOpenWebCandidate[]> {
  const cacheKey = `marginalia:${query.toLowerCase()}`;
  const cached = getCached(upstreamCache, cacheKey);
  if (cached) return cached;

  const apiKey = process.env.MARGINALIA_API_KEY || 'public';
  const url = `https://api2.marginalia-search.com/search?query=${encodeURIComponent(query)}&count=12&nsfw=1`;

  const response = await safeFetch(url, {
    headers: {
      'API-Key': apiKey,
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    },
    timeoutMs: UPSTREAM_TIMEOUT_MS,
    maxBytes: UPSTREAM_MAX_BYTES,
  });

  if (!response.ok) {
    if (response.status === 429) {
      throw new Error('Rate-limited (set MARGINALIA_API_KEY)');
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('Access denied (check MARGINALIA_API_KEY)');
    }
    throw new Error(`Marginalia returned HTTP ${response.status}`);
  }

  const raw = JSON.parse(await response.text()) as unknown;
  const rows: Array<Record<string, unknown>> = Array.isArray(raw)
    ? (raw as Array<Record<string, unknown>>)
    : raw && typeof raw === 'object' && Array.isArray((raw as { results?: unknown }).results)
      ? ((raw as { results: Array<Record<string, unknown>> }).results)
      : [];

  const candidates: RawOpenWebCandidate[] = [];
  for (const item of rows) {
    const itemUrl = typeof item.url === 'string' ? item.url.trim() : '';
    if (!itemUrl || !/^https?:\/\//i.test(itemUrl) || isSlopUrl(itemUrl)) continue;
    const domain = normalizeSmallWebDomain(itemUrl);
    if (!domain) continue;

    const title =
      (typeof item.title === 'string' && decodeHtmlEntities(item.title).trim()) ||
      domain;
    const excerpt =
      typeof item.description === 'string' && item.description.trim()
        ? decodeHtmlEntities(stripHtmlToText(item.description)).slice(0, 320)
        : null;

    candidates.push({
      url: itemUrl,
      domain,
      title,
      excerpt,
      author: null,
      siteName: domain,
      siteUrl: `https://${domain}/`,
      feedUrl: null,
      publishedAt: null,
      source: 'marginalia',
      badges: [{ kind: 'marginalia', label: 'Marginalia small web' }],
      isDomainCard: false,
    });
  }

  setCached(upstreamCache, cacheKey, candidates, SEARCH_CACHE_TTL_MS, SEARCH_CACHE_MAX_ENTRIES);
  return candidates;
}

export async function fetchArenaCandidates(query: string): Promise<RawOpenWebCandidate[]> {
  const token = process.env.ARENA_ACCESS_TOKEN?.trim();
  if (!token) {
    throw new Error('Set ARENA_ACCESS_TOKEN to enable Are.na');
  }

  const cacheKey = `arena:${query.toLowerCase()}`;
  const cached = getCached(upstreamCache, cacheKey);
  if (cached) return cached;

  const url = `https://api.are.na/v3/search?q=${encodeURIComponent(query)}&type=Link`;
  const response = await safeFetch(url, {
    allowAuthorization: true,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    },
    timeoutMs: UPSTREAM_TIMEOUT_MS,
    maxBytes: UPSTREAM_MAX_BYTES,
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error('Are.na rejected ARENA_ACCESS_TOKEN');
    }
    if (response.status === 429) {
      throw new Error('Are.na rate-limited');
    }
    throw new Error(`Are.na returned HTTP ${response.status}`);
  }

  const data = JSON.parse(await response.text()) as {
    data?: Array<Record<string, unknown>>;
    blocks?: Array<Record<string, unknown>>;
    contents?: Array<Record<string, unknown>>;
    results?: Array<Record<string, unknown>>;
  };
  const blocks = Array.isArray(data?.data)
    ? data.data
    : Array.isArray(data?.blocks)
      ? data.blocks
      : Array.isArray(data?.contents)
        ? data.contents
        : Array.isArray(data?.results)
          ? data.results
          : [];

  const candidates: RawOpenWebCandidate[] = [];
  for (const block of blocks) {
    const src = block.source as { url?: unknown; title?: unknown } | null | undefined;
    const attachment = block.attachment as { url?: unknown } | null | undefined;
    const blockUrl =
      (typeof src?.url === 'string' && src.url.trim()) ||
      (typeof attachment?.url === 'string' && attachment.url.trim()) ||
      (typeof block.url === 'string' && /^https?:\/\//i.test(block.url) ? block.url.trim() : '');
    if (!blockUrl || !/^https?:\/\//i.test(blockUrl) || isSlopUrl(blockUrl)) continue;
    const domain = normalizeSmallWebDomain(blockUrl);
    if (!domain || domain === 'are.na') continue;

    const rawTitle =
      (typeof block.title === 'string' && block.title.trim()) ||
      (typeof block.generated_title === 'string' && block.generated_title.trim()) ||
      (typeof src?.title === 'string' && src.title.trim()) ||
      domain;

    const rawDesc =
      typeof block.description === 'string'
        ? block.description
        : block.description &&
            typeof block.description === 'object' &&
            typeof (block.description as { plain?: unknown }).plain === 'string'
          ? ((block.description as { plain: string }).plain)
          : '';
    const excerpt = rawDesc.trim() ? stripHtmlToText(rawDesc).slice(0, 320) : null;

    const connectionsRaw = Array.isArray(block.connections)
      ? (block.connections as Array<{ title?: unknown }>)
      : Array.isArray(block.channels)
        ? (block.channels as Array<{ title?: unknown }>)
        : [];
    const channelTitles = connectionsRaw
      .map(c => (typeof c?.title === 'string' ? c.title.trim() : ''))
      .filter(Boolean);

    let label = 'Are.na';
    let detail: string | undefined;
    if (channelTitles.length > 0) {
      const preview = channelTitles.slice(0, 2).join(', ');
      label = `Are.na · ${preview}`;
      detail =
        channelTitles.length > 2
          ? `in ${preview} +${channelTitles.length - 2} more`
          : `in ${preview}`;
    } else if (typeof block.connected_by_username === 'string' && block.connected_by_username.trim()) {
      detail = `connected by @${block.connected_by_username.trim()}`;
    } else {
      detail = 'Curated link block';
    }

    candidates.push({
      url: blockUrl,
      domain,
      title: decodeHtmlEntities(rawTitle),
      excerpt,
      author: null,
      siteName: domain,
      siteUrl: `https://${domain}/`,
      feedUrl: null,
      publishedAt: safeIsoDate(block.created_at || block.updated_at),
      source: 'arena',
      badges: [{ kind: 'arena', label, detail }],
      isDomainCard: false,
    });
  }

  setCached(upstreamCache, cacheKey, candidates, SEARCH_CACHE_TTL_MS, SEARCH_CACHE_MAX_ENTRIES);
  return candidates;
}

export async function fetchHnCandidates(query: string): Promise<RawOpenWebCandidate[]> {
  const cacheKey = `hn:${query.toLowerCase()}`;
  const cached = getCached(upstreamCache, cacheKey);
  if (cached) return cached;

  const url =
    `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}` +
    `&tags=story&numericFilters=points>25,num_comments>10&hitsPerPage=12`;

  const response = await safeFetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    },
    timeoutMs: UPSTREAM_TIMEOUT_MS,
    maxBytes: UPSTREAM_MAX_BYTES,
  });

  if (!response.ok) {
    throw new Error(`HN Algolia returned HTTP ${response.status}`);
  }
  const data = JSON.parse(await response.text()) as { hits?: Array<Record<string, unknown>> };
  const hits = Array.isArray(data?.hits) ? data.hits : [];

  const candidates: RawOpenWebCandidate[] = [];
  for (const hit of hits) {
    const itemUrl = typeof hit.url === 'string' ? hit.url.trim() : '';
    if (!itemUrl || !/^https?:\/\//i.test(itemUrl) || isSlopUrl(itemUrl)) continue;
    const domain = normalizeSmallWebDomain(itemUrl);
    if (!domain || domain === 'news.ycombinator.com') continue;

    const title =
      typeof hit.title === 'string' && hit.title.trim()
        ? decodeHtmlEntities(hit.title.trim())
        : domain;
    const points = typeof hit.points === 'number' ? hit.points : 0;
    const comments = typeof hit.num_comments === 'number' ? hit.num_comments : 0;
    const objectId =
      typeof hit.objectID === 'string' || typeof hit.objectID === 'number'
        ? String(hit.objectID).trim()
        : '';
    const discussionUrl = objectId
      ? `https://news.ycombinator.com/item?id=${encodeURIComponent(objectId)}`
      : null;

    const submittedIso = safeIsoDate(hit.created_at);
    const submittedYear = submittedIso ? new Date(submittedIso).getUTCFullYear() : null;
    const yearSuffix = submittedYear ? ` · ${submittedYear}` : '';

    const hnLabel =
      comments > 0
        ? `HN · ${points} pts · ${comments} cmts${yearSuffix}`
        : `HN · ${points} pts${yearSuffix}`;
    const hnDetail = `Discussed on Hacker News (${points} points, ${comments} comments${
      submittedYear ? `, submitted ${submittedYear}` : ''
    })`;

    candidates.push({
      url: itemUrl,
      domain,
      title,
      excerpt: null,
      // Never pass HN submitter handle as essay author or HN thread timestamp as publication date
      author: undefined,
      siteName: domain,
      siteUrl: `https://${domain}/`,
      feedUrl: null,
      publishedAt: undefined,
      source: 'hn',
      discussionUrl,
      badges: [
        {
          kind: 'hn',
          label: hnLabel,
          detail: hnDetail,
        },
      ],
      isDomainCard: false,
    });
  }

  setCached(upstreamCache, cacheKey, candidates, SEARCH_CACHE_TTL_MS, SEARCH_CACHE_MAX_ENTRIES);
  return candidates;
}

/**
 * Deterministically reconstruct plain-text abstract from OpenAlex `abstract_inverted_index`.
 */
export function decodeOpenAlexAbstract(
  invertedIndex: unknown,
  maxChars = 240
): string | null {
  if (!invertedIndex || typeof invertedIndex !== 'object' || Array.isArray(invertedIndex)) {
    return null;
  }
  const positioned: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex as Record<string, unknown>)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && Number.isInteger(pos) && pos >= 0 && pos < 10_000) {
        positioned.push([pos, word]);
      }
    }
  }
  if (positioned.length === 0) return null;
  positioned.sort((a, b) => a[0] - b[0]);
  const text = decodeHtmlEntities(
    positioned
      .map(p => p[1])
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
  if (text.length < 15) return null;
  if (text.length <= maxChars) return text;
  // Prefer ending on a clean sentence boundary within maxChars
  const slice = text.slice(0, maxChars);
  const lastSentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
  if (lastSentence >= Math.floor(maxChars * 0.5)) {
    return slice.slice(0, lastSentence + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

export async function fetchScholarCandidates(query: string): Promise<RawOpenWebCandidate[]> {
  const cacheKey = `scholar:${query.toLowerCase()}`;
  const cached = getCached(upstreamCache, cacheKey);
  if (cached) return cached;

  const url =
    `https://api.openalex.org/works?search=${encodeURIComponent(query)}` +
    `&per-page=8&select=id,doi,title,publication_year,cited_by_count,primary_location,authorships,abstract_inverted_index`;

  const response = await safeFetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': `${USER_AGENT} (mailto:openweb@ourss.org)`,
    },
    timeoutMs: UPSTREAM_TIMEOUT_MS,
    maxBytes: UPSTREAM_MAX_BYTES,
  });

  if (!response.ok) {
    throw new Error(`OpenAlex returned HTTP ${response.status}`);
  }
  const data = JSON.parse(await response.text()) as { results?: Array<Record<string, unknown>> };
  const works = Array.isArray(data?.results) ? data.results : [];

  const candidates: RawOpenWebCandidate[] = [];
  for (const work of works) {
    const primaryLocation = work.primary_location as
      | {
          landing_page_url?: unknown;
          pdf_url?: unknown;
          source?: { display_name?: unknown } | null;
        }
      | null
      | undefined;

    const landingUrl =
      (typeof primaryLocation?.landing_page_url === 'string' && primaryLocation.landing_page_url.trim()) ||
      (typeof primaryLocation?.pdf_url === 'string' && primaryLocation.pdf_url.trim()) ||
      (typeof work.doi === 'string' && /^https?:\/\//i.test(work.doi) ? work.doi.trim() : '');

    if (!landingUrl || !/^https?:\/\//i.test(landingUrl) || isSlopUrl(landingUrl)) continue;
    const domain = normalizeSmallWebDomain(landingUrl);
    if (!domain) continue;

    const title =
      typeof work.title === 'string' && work.title.trim()
        ? decodeHtmlEntities(work.title.trim())
        : domain;
    const authorships = Array.isArray(work.authorships)
      ? (work.authorships as Array<{ author?: { display_name?: unknown } }>)
      : [];
    const authorNames = authorships
      .map(a => (typeof a?.author?.display_name === 'string' ? a.author.display_name.trim() : ''))
      .filter(Boolean);
    const author =
      authorNames.length > 3
        ? `${authorNames.slice(0, 3).join(', ')} et al.`
        : authorNames.join(', ') || null;

    const year = typeof work.publication_year === 'number' ? work.publication_year : null;
    const citedBy = typeof work.cited_by_count === 'number' ? work.cited_by_count : 0;
    const venueName =
      typeof primaryLocation?.source?.display_name === 'string' &&
      primaryLocation.source.display_name.trim()
        ? primaryLocation.source.display_name.trim()
        : null;

    const scholarLabel =
      citedBy > 0
        ? `OpenAlex · ${citedBy} ${citedBy === 1 ? 'citation' : 'citations'}${year ? ` · ${year}` : ''}`
        : `OpenAlex · ${year || 'Scholarly'}`;

    const decodedAbstract = decodeOpenAlexAbstract(work.abstract_inverted_index, 240);

    candidates.push({
      url: landingUrl,
      domain,
      title,
      excerpt: decodedAbstract || (venueName ? `Published in ${venueName}` : null),
      author,
      siteName: venueName || domain,
      siteUrl: `https://${domain}/`,
      feedUrl: null,
      publishedAt: year && year >= 1900 && year <= 2100 ? `${year}-01-01T00:00:00.000Z` : null,
      source: 'scholar',
      badges: [
        {
          kind: 'scholar',
          label: scholarLabel,
          detail: venueName || undefined,
        },
      ],
      isDomainCard: false,
      scholarCitations: citedBy,
    });
  }

  setCached(upstreamCache, cacheKey, candidates, SEARCH_CACHE_TTL_MS, SEARCH_CACHE_MAX_ENTRIES);
  return candidates;
}

function unwrapXmlText(raw: string): string {
  const withoutCdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decodeHtmlEntities(stripHtmlToText(withoutCdata)).replace(/\s+/g, ' ').trim();
}

function extractXmlTagInner(block: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = re.exec(block);
  return m ? m[1] : null;
}

/**
 * Pure deterministic Atom 1.0 parser for Kagi Small Web's live essay feed
 * (`https://kagi.com/api/v1/smallweb/feed/`). Zero XXE surface, zero AI.
 */
export function parseKagiSmallWebAtom(xml: string): SmallWebAtomEntry[] {
  if (!xml || typeof xml !== 'string') return [];
  const entries = extractBalancedBlocks(xml, 'entry', 300);
  const parsed: SmallWebAtomEntry[] = [];
  const seenUrls = new Set<string>();

  for (const { innerHtml } of entries) {
    // Prefer <link rel="alternate" href="..."/>, fall back to first <link href="..."/>
    let entryUrl: string | null = null;
    const linkRe = /<link\b[^>]{1,2048}>/gi;
    let lm: RegExpExecArray | null;
    let firstHref: string | null = null;
    while ((lm = linkRe.exec(innerHtml)) !== null) {
      const tag = lm[0];
      const href = extractAttr(tag, 'href');
      if (!href || !/^https?:\/\//i.test(href)) continue;
      if (!firstHref) firstHref = href;
      const rel = (extractAttr(tag, 'rel') || 'alternate').toLowerCase();
      if (rel === 'alternate') {
        entryUrl = href;
        break;
      }
    }
    entryUrl = entryUrl || firstHref;
    if (!entryUrl) {
      const idInner = extractXmlTagInner(innerHtml, 'id');
      const idText = idInner ? unwrapXmlText(idInner) : '';
      if (/^https?:\/\//i.test(idText)) entryUrl = idText;
    }
    if (!entryUrl || isSlopUrl(entryUrl)) continue;

    const canonical = canonicalizeArticleUrl(entryUrl);
    if (seenUrls.has(canonical)) continue;
    seenUrls.add(canonical);

    const domain = normalizeSmallWebDomain(entryUrl);
    if (!domain) continue;

    const rawTitle = extractXmlTagInner(innerHtml, 'title');
    const title = rawTitle ? unwrapXmlText(rawTitle) : '';
    if (!title) continue;

    const rawSummary =
      extractXmlTagInner(innerHtml, 'summary') || extractXmlTagInner(innerHtml, 'content');
    const excerptText = rawSummary ? unwrapXmlText(rawSummary) : '';
    const excerpt = excerptText ? excerptText.slice(0, 320) : null;

    const authorBlock = extractXmlTagInner(innerHtml, 'author');
    const authorNameRaw = authorBlock
      ? extractXmlTagInner(authorBlock, 'name') || authorBlock
      : null;
    const author = authorNameRaw ? unwrapXmlText(authorNameRaw).slice(0, 120) || null : null;

    const publishedRaw =
      extractXmlTagInner(innerHtml, 'published') || extractXmlTagInner(innerHtml, 'updated');
    const publishedAt = publishedRaw ? safeIsoDate(unwrapXmlText(publishedRaw)) : null;

    parsed.push({
      url: entryUrl,
      domain,
      title,
      excerpt,
      author,
      publishedAt,
    });
  }

  return parsed;
}

const QUERY_STOP_WORDS = new Set([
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

export function matchSmallWebAtomEntries(
  entries: SmallWebAtomEntry[],
  query: string,
  limit = 15
): RawOpenWebCandidate[] {
  const cleanQuery = (query || '').trim().toLowerCase();
  const rawTokens = cleanQuery.split(/\s+/).filter(t => t.length >= 2);
  const meaningful = rawTokens.filter(t => !QUERY_STOP_WORDS.has(t));
  const tokens = meaningful.length > 0 ? meaningful : rawTokens;

  const matched: Array<{ entry: SmallWebAtomEntry; score: number }> = [];

  for (const entry of entries) {
    if (tokens.length === 0) {
      matched.push({ entry, score: 1 });
      continue;
    }

    const titleLower = entry.title.toLowerCase();
    const excerptLower = (entry.excerpt || '').toLowerCase();
    const domainLower = entry.domain.toLowerCase();
    const authorLower = (entry.author || '').toLowerCase();

    let score = 0;
    let hits = 0;
    if (titleLower.includes(cleanQuery)) score += 40;
    else if (excerptLower.includes(cleanQuery)) score += 20;

    for (const tok of tokens) {
      let tokenHit = false;
      if (titleLower.includes(tok)) {
        score += 16;
        tokenHit = true;
      }
      if (domainLower.includes(tok)) {
        score += 12;
        tokenHit = true;
      }
      if (excerptLower.includes(tok)) {
        score += 8;
        tokenHit = true;
      }
      if (authorLower.includes(tok)) {
        score += 6;
        tokenHit = true;
      }
      if (tokenHit) hits++;
    }

    const requiredHits = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.6);
    if (hits >= requiredHits && score > 0) {
      matched.push({ entry, score });
    }
  }

  matched.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const at = a.entry.publishedAt ? new Date(a.entry.publishedAt).getTime() : 0;
    const bt = b.entry.publishedAt ? new Date(b.entry.publishedAt).getTime() : 0;
    return bt - at || a.entry.title.localeCompare(b.entry.title);
  });

  return matched.slice(0, limit).map(({ entry }) => {
    const dir = findExactDirectoryEntry(entry.domain);
    return {
      url: entry.url,
      domain: entry.domain,
      title: entry.title,
      excerpt: entry.excerpt,
      author: entry.author,
      siteName: dir?.title || entry.domain,
      siteUrl: `https://${entry.domain}/`,
      feedUrl: dir?.url || null,
      publishedAt: entry.publishedAt,
      source: 'smallweb',
      badges: [
        {
          kind: 'smallweb',
          label: 'Kagi Small Web · Essay',
          detail: 'Kagi Small Web live feed',
        },
      ],
      isDomainCard: false,
    };
  });
}

async function fetchKagiSmallWebAtomEntries(): Promise<SmallWebAtomEntry[]> {
  if (smallWebAtomCache && Date.now() <= smallWebAtomCache.expiresAt) {
    return smallWebAtomCache.value;
  }
  if (env.NODE_ENV === 'test') {
    return [];
  }

  const response = await safeFetch(KAGI_SMALLWEB_ATOM_URL, {
    headers: {
      Accept: 'application/atom+xml, application/xml, text/xml, */*',
      'User-Agent': USER_AGENT,
    },
    timeoutMs: SMALLWEB_ATOM_TIMEOUT_MS,
    maxBytes: SMALLWEB_ATOM_MAX_BYTES,
  });

  if (!response.ok) {
    throw new Error(`Kagi Small Web feed returned HTTP ${response.status}`);
  }

  const xml = await response.text();
  const entries = parseKagiSmallWebAtom(xml);
  smallWebAtomCache = {
    value: entries,
    expiresAt: Date.now() + SMALLWEB_ATOM_CACHE_TTL_MS,
  };
  return entries;
}

const LOCAL_SMALLWEB_ATOM_POOL = 20;
const LOCAL_SMALLWEB_DIR_POOL = 25;
const LOCAL_NEIGHBORHOOD_POOL = 25;

async function fetchLocalSmallWebCandidates(
  query: string
): Promise<RawOpenWebCandidate[]> {
  const [atomEntries, dirEntries] = await Promise.all([
    fetchKagiSmallWebAtomEntries().catch(() => [] as SmallWebAtomEntry[]),
    searchSmallWebDomains(query, LOCAL_SMALLWEB_DIR_POOL),
  ]);

  const atomCandidates = matchSmallWebAtomEntries(atomEntries, query, LOCAL_SMALLWEB_ATOM_POOL);

  const directoryCandidates: RawOpenWebCandidate[] = dirEntries.map(entry => ({
    url: `https://${entry.domain}/`,
    domain: entry.domain,
    // Never fabricate mashed slugs; use curated title when present or clean normalized domain
    title: entry.title || entry.domain,
    excerpt: entry.description || null,
    author: null,
    // Keep siteName empty on bare domain cards so UI never repeats domain twice
    siteName: '',
    siteUrl: `https://${entry.domain}/`,
    feedUrl: entry.feedUrl,
    publishedAt: null,
    source: 'smallweb',
    badges: [
      { kind: 'smallweb', label: 'Kagi Small Web' },
      ...(entry.feedUrl ? [{ kind: 'rss' as const, label: 'RSS available' }] : []),
    ],
    isDomainCard: true,
  }));

  return [...atomCandidates, ...directoryCandidates];
}

async function fetchLocalNeighborhoodCandidates(
  userId: string,
  query: string
): Promise<RawOpenWebCandidate[]> {
  const [neighborhoodResult, footnotes] = await Promise.all([
    getNeighborhoodForUser(userId, query, LOCAL_NEIGHBORHOOD_POOL),
    extractCommunityFootnotes(userId).catch(() => []),
  ]);
  const neighborhoodSites = neighborhoodResult.sites;

  const candidates: RawOpenWebCandidate[] = [];

  for (const site of neighborhoodSites) {
    if (isSlopUrl(site.url)) continue;
    const voucherNames = site.vouchedBy.map(v => v.feedTitle);
    const isRoot = new URL(site.url).pathname === '/' || new URL(site.url).pathname === '';
    const badges: ProvenanceBadge[] = [
      {
        kind: 'blogroll',
        label: formatBlogrollVoucherLabel(voucherNames),
        detail: voucherNames.join(', '),
      },
    ];
    if (site.inSmallWeb) {
      badges.unshift({ kind: 'smallweb', label: 'Kagi Small Web' });
    }
    if (site.feedUrl) {
      badges.push({ kind: 'rss', label: 'RSS available' });
    }
    candidates.push({
      url: site.url,
      domain: site.domain,
      title: site.title || site.domain,
      excerpt: site.description,
      author: null,
      siteName: isRoot ? '' : site.title || site.domain,
      siteUrl: `https://${site.domain}/`,
      feedUrl: site.feedUrl,
      publishedAt: site.lastSeenAt,
      source: 'blogroll',
      badges,
      vouchedByFeeds: voucherNames,
      isDomainCard: isRoot,
    });
  }

  const cleanQuery = query.trim().toLowerCase();
  const tokens = cleanQuery.split(/\s+/).filter(Boolean);

  for (const fn of footnotes) {
    if (isSlopUrl(fn.url)) continue;
    const domain = normalizeSmallWebDomain(fn.siteUrl || fn.url);
    if (!domain) continue;

    // Only include real member-cited footnotes (feed:* entries are already covered by blogroll_edges)
    const memberCiters = fn.citedBy.filter(c => !c.userId.startsWith('feed:'));
    if (memberCiters.length === 0) continue;

    if (tokens.length > 0) {
      const hay = `${fn.title} ${domain} ${fn.description || ''} ${memberCiters
        .map(m => `${m.username} ${m.displayName || ''}`)
        .join(' ')}`.toLowerCase();
      if (!tokens.every(tok => hay.includes(tok))) continue;
    }

    const memberNames = memberCiters.map(m => m.username);
    const labelMembers = memberNames
      .slice(0, 2)
      .map(u => `@${u}`)
      .join(', ');

    candidates.push({
      url: fn.siteUrl || fn.url,
      domain,
      title: fn.title || domain,
      excerpt: fn.description,
      author: null,
      siteName: '',
      siteUrl: fn.siteUrl || `https://${domain}/`,
      feedUrl: fn.feedUrl,
      publishedAt: fn.lastPostAt,
      source: 'blogroll',
      badges: [
        {
          kind: 'footnote',
          label: `Cited by ${labelMembers}`,
          detail: `${fn.citedCount} ${fn.citedCount === 1 ? 'citation' : 'citations'}`,
        },
        ...(fn.feedUrl ? [{ kind: 'rss' as const, label: 'RSS available' }] : []),
      ],
      vouchedByMembers: memberNames,
      isDomainCard: true,
    });
  }

  return candidates;
}

// ── Deterministic Provenance Merging & Ranking (ZERO AI) ─────────────────────

export interface ProvenanceEnrichmentContext {
  query: string;
  smallwebByDomain: Map<string, { domain: string; feedUrl: string; title: string | null }>;
  vouchersByDomain: Map<string, string[]>;
  memberCitersByDomain: Map<string, { members: string[]; citedCount: number }>;
  subscribedDomains: Set<string>;
  subscribedFeedUrlKeys: Set<string>;
}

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

// ── Clean Outside-Article Reader + Deterministic Page-Craft Telemetry ────────

function extractAttr(tag: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  if (!m) return null;
  return decodeHtmlEntities((m[1] ?? m[2] ?? m[3] ?? '').trim());
}

function resolveHttpUrl(raw: string | null | undefined, base: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^(?:javascript:|vbscript:|data:|mailto:|tel:)/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed, base);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * O(N) balanced-tag remover that handles nested tags cleanly without ReDoS.
 */
function stripBalancedTag(html: string, tagName: string): string {
  const tokenRe = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, 'gi');
  let out = '';
  let lastIndex = 0;
  let depth = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(html)) !== null) {
    const isClosing = Boolean(match[1]);
    const isSelfClosing = match[0].endsWith('/>');

    if (!isClosing) {
      if (depth === 0) {
        out += html.slice(lastIndex, match.index);
      }
      if (!isSelfClosing) depth++;
      else if (depth === 0) lastIndex = tokenRe.lastIndex;
    } else if (depth > 0) {
      depth--;
      if (depth === 0) {
        lastIndex = tokenRe.lastIndex;
      }
    }
  }

  if (depth === 0) {
    out += html.slice(lastIndex);
  }
  return out;
}

/**
 * O(N) balanced-tag extractor returning inner HTML of top-level occurrences of `tagName`.
 */
function extractBalancedBlocks(
  html: string,
  tagName: string,
  maxBlocks = 40
): Array<{ openTag: string; innerHtml: string }> {
  const tokenRe = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, 'gi');
  const blocks: Array<{ openTag: string; innerHtml: string }> = [];
  let depth = 0;
  let startInner = 0;
  let currentOpenTag = '';
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(html)) !== null && blocks.length < maxBlocks) {
    const isClosing = Boolean(match[1]);
    const isSelfClosing = match[0].endsWith('/>');
    if (isSelfClosing) continue;

    if (!isClosing) {
      if (depth === 0) {
        currentOpenTag = match[0];
        startInner = tokenRe.lastIndex;
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0) {
        blocks.push({
          openTag: currentOpenTag,
          innerHtml: html.slice(startInner, match.index),
        });
      }
    }
  }

  return blocks;
}

function measureTrackersAndScripts(rawHtml: string): {
  scriptCount: number;
  trackerCount: number;
} {
  let scriptCount = 0;
  let trackerCount = 0;

  // 1) Inspect <script> tags (both external src and inline body)
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(rawHtml)) !== null) {
    scriptCount++;
    const attrs = match[1] || '';
    const body = match[2] || '';
    const src = extractAttr(`<script ${attrs}>`, 'src');
    if (src) {
      if (KNOWN_TRACKER_PATTERNS.some(p => p.re.test(src))) {
        trackerCount++;
      }
    } else if (body) {
      const matchedInline = new Set<string>();
      for (const p of KNOWN_TRACKER_PATTERNS) {
        if (p.re.test(body)) matchedInline.add(p.id);
      }
      trackerCount += matchedInline.size;
    }
  }

  // Also count self-closing/unclosed <script .../> tags if any
  const totalScriptOpens = (rawHtml.match(/<script\b[^>]*>/gi) || []).length;
  if (totalScriptOpens > scriptCount) {
    scriptCount = totalScriptOpens;
  }

  // 2) Inspect <iframe> and <img> tags for tracker destinations
  const embedRe = /<(?:iframe|img)\b[^>]{1,2048}>/gi;
  while ((match = embedRe.exec(rawHtml)) !== null) {
    const src = extractAttr(match[0], 'src');
    if (src && KNOWN_TRACKER_PATTERNS.some(p => p.re.test(src))) {
      trackerCount++;
    }
  }

  return { scriptCount, trackerCount };
}

function scoreContentBlock(openTag: string, innerHtml: string): number {
  const attrsLower = openTag.toLowerCase();
  if (
    /\b(?:nav|sidebar|footer|comment|comments|related|share|social|promo|cookie|banner|modal|popup|menu|breadcrumb)\b/.test(
      attrsLower
    )
  ) {
    return -1000;
  }

  const paragraphs = innerHtml.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];
  let pTextLen = 0;
  for (const p of paragraphs) {
    const text = stripHtmlToText(p);
    if (text.length >= 25) pTextLen += text.length;
  }

  const allText = stripHtmlToText(innerHtml);
  const links = innerHtml.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
  let linkTextLen = 0;
  for (const a of links) {
    linkTextLen += stripHtmlToText(a).length;
  }
  const linkDensity = allText.length > 0 ? linkTextLen / allText.length : 1;

  let score = pTextLen + paragraphs.length * 40 + Math.min(allText.length, 6000) * 0.25;
  if (/\b(?:article|post|entry|story|prose|markdown|content|main|body)\b/.test(attrsLower)) {
    score += 180;
  }
  if (linkDensity > 0.45) {
    score *= 0.35;
  }
  return score;
}

function stripTrackingPixels(html: string): string {
  return html.replace(/<img\b[^>]{1,2048}>/gi, tag => {
    const src = extractAttr(tag, 'src') || '';
    if (src && KNOWN_TRACKER_PATTERNS.some(p => p.re.test(src))) {
      return '';
    }
    const width = extractAttr(tag, 'width');
    const height = extractAttr(tag, 'height');
    if (
      (width !== null && /^(?:0|1)(?:px)?$/i.test(width)) ||
      (height !== null && /^(?:0|1)(?:px)?$/i.test(height))
    ) {
      return '';
    }
    return tag;
  });
}

const GENERIC_UI_HEADINGS = new Set([
  'console',
  'home',
  'index',
  'menu',
  'app',
  'navigation',
  'nav',
  'sidebar',
  'settings',
  'search',
  'login',
  'sign in',
  'dashboard',
  'welcome',
  'untitled',
  'main',
  'content',
  'header',
  'footer',
  'modal',
  'dialog',
  'controls',
  'tools',
  'help',
  'about',
  'info',
  'error',
  'loading',
]);

const TOOL_TITLE_RE =
  /\b(?:console|tool|app|web app|playground|calculator|simulator|editor|generator|converter|visualizer|explorer|sandbox|viewer|dashboard|client|terminal|debugger|decentralised|decentralized)\b/i;

const APP_UI_SCAFFOLDING_RE =
  /\b(?:ignore list|this console ignores|enter a url|click to open console|keyboard shortcuts|reset settings|clear cache|export json|import json)\b/i;

const BOILERPLATE_PROMO_SENTENCE_RES = [
  /^subscribe to (?:our|the|my) newsletter\.?$/i,
  /^support\b.{0,100}\b(?:paypal|patreon|ko-fi|kofi|buy me a coffee)\.?$/i,
  /^read\b.{0,100}\boffline\.?$/i,
  /^(?:view\s+(?:original|dithered|full[- ]size|high[- ]res)\s+image\.?\s*)+$/i,
  /^(?:share this|follow us on|join our mailing list|sign up for (?:our|the) newsletter)\.?$/i,
  /^(?:tap or click to (?:unmute|play|pause)|click to (?:unmute|play|pause)|tap to (?:unmute|play|pause)|your browser (?:does not support|can['’]?t play))[\s\S]{0,120}$/i,
];

const INLINE_IMAGE_TOGGLE_PHRASE_RE = /\bview\s+(?:original|dithered)\s+image\b\.?/gi;

function normalizeHeadingForCompare(text: string): string {
  return decodeHtmlEntities(stripHtmlToText(text))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGenericUiHeading(text: string): boolean {
  const norm = normalizeHeadingForCompare(text);
  if (!norm) return true;
  return GENERIC_UI_HEADINGS.has(norm);
}

export function pickBestArticleTitle(opts: {
  metaTitle: string;
  rawPageTitle: string;
  h1Title: string;
  fallbackTitle: string;
  domain: string;
}): string {
  const metaTitle = opts.metaTitle.replace(/\s+/g, ' ').trim();
  const rawPageTitle = opts.rawPageTitle.replace(/\s+/g, ' ').trim();
  const h1Title = opts.h1Title.replace(/\s+/g, ' ').trim();
  const fallbackTitle = opts.fallbackTitle.replace(/\s+/g, ' ').trim();

  // If fallbackTitle is meaningful (>= 12 chars, non-generic) and <title>/og:title is just
  // "<Author>: <fallbackTitle>", "<Site> — <fallbackTitle>", or "<fallbackTitle> | <Site>",
  // prefer the cleaner unprefixed fallbackTitle so author/site names aren't repeated under the byline.
  const pageTitleCandidate = (metaTitle && !isGenericUiHeading(metaTitle))
    ? metaTitle
    : rawPageTitle;
  if (
    fallbackTitle.length >= 12 &&
    !isGenericUiHeading(fallbackTitle) &&
    pageTitleCandidate &&
    fallbackTitle.length < pageTitleCandidate.length
  ) {
    const normFallback = normalizeHeadingForCompare(fallbackTitle);
    const unwrappedCandidates = getTitleMatchCandidates(pageTitleCandidate);
    if (normFallback && unwrappedCandidates.includes(normFallback)) {
      return fallbackTitle;
    }
  }

  // If <h1> is a clean unwrapped headline matching <title> (either trailing `Title | Site`
  // or leading `Author: Title` / `Site — Title`), prefer the cleaner <h1> — never a generic UI heading.
  if (
    h1Title &&
    !isGenericUiHeading(h1Title) &&
    h1Title.split(/\s+/).length >= 2 &&
    rawPageTitle
  ) {
    const normH1 = normalizeHeadingForCompare(h1Title);
    const rawUnwrapped = getTitleMatchCandidates(rawPageTitle);
    if (
      normH1 &&
      (normalizeHeadingForCompare(rawPageTitle).startsWith(normH1) ||
        (h1Title.split(/\s+/).length >= 3 && rawUnwrapped.includes(normH1)))
    ) {
      return h1Title;
    }
  }

  if (metaTitle && !isGenericUiHeading(metaTitle)) {
    return metaTitle;
  }
  if (rawPageTitle && !isGenericUiHeading(rawPageTitle)) {
    return rawPageTitle;
  }
  if (fallbackTitle && !isGenericUiHeading(fallbackTitle)) {
    return fallbackTitle;
  }

  // Only fall back to <h1> if it isn't a stray generic/short UI heading contradicting fallbackTitle
  if (h1Title && !isGenericUiHeading(h1Title)) {
    const h1Words = h1Title.split(/\s+/).filter(Boolean).length;
    if (h1Words > 2 || (!fallbackTitle && !rawPageTitle)) {
      return h1Title;
    }
  }

  return fallbackTitle || rawPageTitle || metaTitle || opts.domain;
}

function getTitleMatchCandidates(title: string): string[] {
  const candidates = new Set<string>();
  const trimmed = decodeHtmlEntities(title).replace(/\s+/g, ' ').trim();
  const full = normalizeHeadingForCompare(trimmed);
  if (full) candidates.add(full);

  // Leading `Author: Title` / `Site — Title` / `Site – Title` / `Site | Title` / `Site - Title`
  const prefixMatch = /^[^:—–|\-]{2,60}(?::\s+|\s+[—–|\-]\s+)(.+)$/.exec(trimmed);
  if (prefixMatch?.[1]) {
    const suffix = normalizeHeadingForCompare(prefixMatch[1]);
    if (suffix.length >= 6) candidates.add(suffix);
  }

  // Trailing `Title | Site` / `Title — Site` / `Title – Site` / `Title - Site`
  const suffixMatch = /^(.+?)\s+[—–|\-]\s+[^—–|\-]{2,50}$/.exec(trimmed);
  if (suffixMatch?.[1]) {
    const prefix = normalizeHeadingForCompare(suffixMatch[1]);
    if (prefix.length >= 6) candidates.add(prefix);
  }

  return Array.from(candidates);
}

export function stripLeadingDuplicateHeading(
  html: string,
  title: string,
  extraTitles: string[] = []
): string {
  const titleCandidateSet = new Set<string>();
  for (const t of [title, ...extraTitles]) {
    if (!t) continue;
    for (const c of getTitleMatchCandidates(t)) {
      titleCandidateSet.add(c);
    }
  }
  const titleCandidates = Array.from(titleCandidateSet);
  if (titleCandidates.length === 0) return html;

  // Locate the first substantive prose paragraph (>= 80 chars of text) so a decorative hero
  // `<p><img ...></p>` or short subtitle before `<h1>` does not block duplicate-heading removal.
  let firstLongPIdx = -1;
  const pRe = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(html)) !== null) {
    const pText = decodeHtmlEntities(stripHtmlToText(pm[1])).replace(/\s+/g, ' ').trim();
    if (pText.length >= 80) {
      firstLongPIdx = pm.index;
      break;
    }
  }

  const scanLimit = Math.min(2_000, firstLongPIdx === -1 ? html.length : firstLongPIdx);
  const headRegion = html.slice(0, scanLimit);
  const tailRegion = html.slice(scanLimit);

  const headingMatch = /<(h[12])\b[^>]*>([\s\S]{1,400}?)<\/\1>/i.exec(headRegion);
  if (!headingMatch) return html;

  const normHeading = normalizeHeadingForCompare(headingMatch[2]);
  if (!normHeading) return html;

  const matchesTitle = titleCandidates.some(cand => {
    if (normHeading === cand) return true;
    if (normHeading.length >= 8 && cand.length >= 8) {
      if (
        (cand.startsWith(normHeading) || normHeading.startsWith(cand)) &&
        Math.min(normHeading.length, cand.length) / Math.max(normHeading.length, cand.length) >= 0.7
      ) {
        return true;
      }
    }
    return false;
  });

  if (!matchesTitle) return html;

  const updatedHead =
    headRegion.slice(0, headingMatch.index) +
    headRegion.slice(headingMatch.index + headingMatch[0].length);
  return (updatedHead + tailRegion).trim();
}

function isBoilerplatePromoText(text: string): boolean {
  const trimmed = decodeHtmlEntities(text).replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.length > 260) return false;
  if (BOILERPLATE_PROMO_SENTENCE_RES.some(re => re.test(trimmed))) return true;

  // Handle multi-sentence promo paragraphs (e.g. "Subscribe to our newsletter. Support X via Patreon.")
  const sentences = trimmed
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(Boolean);
  if (sentences.length >= 2 && sentences.length <= 5) {
    return sentences.every(s => BOILERPLATE_PROMO_SENTENCE_RES.some(re => re.test(s)));
  }
  return false;
}

function stripImageToggleControls(html: string): string {
  // Remove dedicated toggle elements (<a|span|button|div|p|figcaption>) whose text is purely
  // "View original image" / "View dithered image", plus inline phrase leaks.
  let out = html.replace(
    /<(a|span|button|div|p|figcaption)\b[^>]*>((?:(?!<(?:p|div|figure|img)\b)[\s\S]){0,240}?)<\/\1>/gi,
    (full, _tag, inner) => {
      const text = decodeHtmlEntities(stripHtmlToText(inner)).replace(/\s+/g, ' ').trim();
      if (/^(?:view\s+(?:original|dithered|full[- ]size|high[- ]res)\s+image\.?\s*)+$/i.test(text)) {
        return '';
      }
      return full;
    }
  );
  out = out.replace(INLINE_IMAGE_TOGGLE_PHRASE_RE, '');
  return out;
}

function pruneEmptyElements(html: string): string {
  let current = html;
  const emptyTagRe = /<(li|ul|ol|p|div|span|figcaption)\b[^>]*>([\s\S]*?)<\/\1>/gi;

  for (let pass = 0; pass < 10; pass++) {
    const next = current.replace(emptyTagRe, (full, _tag, inner) => {
      // Never prune elements that still contain images, rules, tables, or code blocks
      if (/<(?:img|hr|table|pre|code)\b/i.test(inner)) return full;
      // Only inspect leaf-most candidate if nested tags of same/container types still wrap text
      const text = decodeHtmlEntities(stripHtmlToText(inner))
        .replace(/[\u00a0\s.,·•:;|\-–—()[\]]+/g, '')
        .trim();
      return text.length === 0 ? '' : full;
    });
    if (next === current) break;
    current = next;
  }
  return current.trim();
}

function stripBoilerplatePromoBlocks(html: string): string {
  let out = html.replace(/<(p|li|figcaption|span)\b[^>]*>((?:(?!<(?:p|div|figure|img)\b)[\s\S]){0,500}?)<\/\1>/gi, (full, _tag, inner) => {
    const text = stripHtmlToText(inner);
    return isBoilerplatePromoText(text) ? '' : full;
  });

  // Leaf <div> blocks (without nested <p>/<div>/<img>) that are purely boilerplate promo/media captions
  out = out.replace(/<div\b[^>]*>((?:(?!<(?:p|div|figure|img)\b)[\s\S]){0,500}?)<\/div>/gi, (full, inner) => {
    const text = stripHtmlToText(inner);
    return isBoilerplatePromoText(text) ? '' : full;
  });

  // Standalone promo/image-toggle <a> elements (e.g. "View original image", "View dithered image")
  out = out.replace(/<a\b[^>]*>([\s\S]{1,180}?)<\/a>/gi, (full, inner) => {
    const text = stripHtmlToText(inner);
    return isBoilerplatePromoText(text) ? '' : full;
  });

  // Iteratively prune any now-empty <li>, <ul>, <ol>, <p>, <div>, <span>, <figcaption> shells
  return pruneEmptyElements(out);
}

export function verifyRssSinceYear(
  oldestYear: number | null,
  currentYear = new Date().getUTCFullYear()
): number | null {
  if (oldestYear === null || !Number.isFinite(oldestYear)) return null;
  // Require strictly > 1 year older than current year (at least 2+ years of real feed history)
  return oldestYear < currentYear - 1 ? oldestYear : null;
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
 * Pure, 100% deterministic HTML article extractor + page-craft telemetry inspector.
 * Inspects raw HTML BEFORE stripping anything, then extracts clean, XSS-sanitized
 * reader HTML with relative links resolved against the canonical URL.
 */
export function extractReadableArticleFromHtml(
  rawHtml: string,
  pageUrl: string,
  options: ReadExternalArticleOptions = {}
): ExtractedReadableArticle {
  const htmlBytes = Buffer.byteLength(rawHtml, 'utf8');
  const { scriptCount, trackerCount } = measureTrackersAndScripts(rawHtml);

  // Measure interactive web-app DOM controls BEFORE stripping
  const buttonCount = (rawHtml.match(/<button\b/gi) || []).length;
  const inputCount = (rawHtml.match(/<(?:input|textarea|select)\b/gi) || []).length;
  const canvasCount = (rawHtml.match(/<canvas\b/gi) || []).length;
  const interactiveControlCount = buttonCount + inputCount + canvasCount * 3;

  // Extract <link> tags for canonical URL and RSS/Atom feeds
  let canonicalUrl = pageUrl;
  let feedUrl: string | null = null;
  let feedTitle: string | null = null;

  const linkTagRe = /<link\b[^>]{1,2048}>/gi;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = linkTagRe.exec(rawHtml)) !== null) {
    const tag = linkMatch[0];
    const rel = (extractAttr(tag, 'rel') || '').toLowerCase();
    const href = extractAttr(tag, 'href');
    if (!href) continue;

    if (rel === 'canonical') {
      const resolved = resolveHttpUrl(href, pageUrl);
      if (resolved) canonicalUrl = resolved;
    } else if (!feedUrl && rel.split(/\s+/).includes('alternate')) {
      const type = (extractAttr(tag, 'type') || '').toLowerCase();
      if (
        type.includes('application/rss+xml') ||
        type.includes('application/atom+xml') ||
        type.includes('application/feed+json')
      ) {
        const resolved = resolveHttpUrl(href, canonicalUrl);
        if (resolved) {
          feedUrl = resolved;
          feedTitle = extractAttr(tag, 'title') || null;
        }
      }
    }
  }

  const parsedCanonical = new URL(canonicalUrl);
  const domain =
    normalizeSmallWebDomain(parsedCanonical.hostname) ||
    parsedCanonical.hostname.toLowerCase().replace(/^www\./, '');
  const siteUrl = `${parsedCanonical.protocol}//${parsedCanonical.host}/`;

  // Extract metadata from <meta> tags
  const metaMap = new Map<string, string>();
  const metaTagRe = /<meta\b[^>]{1,2048}>/gi;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = metaTagRe.exec(rawHtml)) !== null) {
    const tag = metaMatch[0];
    const key = (extractAttr(tag, 'property') || extractAttr(tag, 'name') || '').toLowerCase();
    const content = extractAttr(tag, 'content');
    if (key && content && !metaMap.has(key)) {
      metaMap.set(key, content);
    }
  }

  // Extract <title>, first <h1>, <time datetime>, and rel="author" before stripping chrome
  const titleTagMatch = /<title\b[^>]*>([\s\S]{1,400}?)<\/title>/i.exec(rawHtml);
  const h1Match = /<h1\b[^>]*>([\s\S]{1,400}?)<\/h1>/i.exec(rawHtml);
  const timeMatch = /<time\b[^>]*\bdatetime\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(rawHtml);
  const authorRelMatch =
    /<a\b[^>]{0,600}\brel\s*=\s*(?:"[^"]*\bauthor\b[^"]*"|'[^']*\bauthor\b[^']*')[^>]{0,600}>([\s\S]{1,160}?)<\/a>/i.exec(
      rawHtml
    );

  const rawPageTitle = titleTagMatch ? decodeHtmlEntities(stripHtmlToText(titleTagMatch[1])) : '';
  const h1Title = h1Match ? decodeHtmlEntities(stripHtmlToText(h1Match[1])) : '';
  const siteName =
    metaMap.get('og:site_name') ||
    metaMap.get('application-name') ||
    domain;

  const title = pickBestArticleTitle({
    metaTitle: metaMap.get('og:title') || metaMap.get('twitter:title') || '',
    rawPageTitle,
    h1Title,
    fallbackTitle: options.fallbackTitle || '',
    domain,
  });

  const byline =
    metaMap.get('author') ||
    metaMap.get('article:author') ||
    metaMap.get('dc.creator') ||
    (authorRelMatch ? decodeHtmlEntities(stripHtmlToText(authorRelMatch[1])) : null) ||
    null;

  const publishedAt = safeIsoDate(
    metaMap.get('article:published_time') ||
      metaMap.get('og:published_time') ||
      metaMap.get('date') ||
      metaMap.get('pubdate') ||
      metaMap.get('dc.date') ||
      timeMatch?.[1] ||
      timeMatch?.[2] ||
      null
  );

  const imageUrl =
    resolveHttpUrl(
      metaMap.get('og:image') ||
        metaMap.get('og:image:secure_url') ||
        metaMap.get('twitter:image') ||
        metaMap.get('twitter:image:src') ||
        '',
      canonicalUrl
    ) || null;

  // Strip executable/media/style/chrome blocks (INCLUDING inner fallback text like <video>...</video>)
  const bodyBlocks = extractBalancedBlocks(rawHtml, 'body', 1);
  let cleaned = bodyBlocks[0]?.innerHtml ?? rawHtml;
  for (const tag of [
    'script',
    'style',
    'noscript',
    'template',
    'svg',
    'iframe',
    'form',
    'video',
    'audio',
  ]) {
    cleaned = stripBalancedTag(cleaned, tag);
  }
  cleaned = stripTrackingPixels(cleaned);

  // Candidate container priority: <article> -> <main> -> highest-paragraph-density <div>/<section> -> <body>
  let selectedHtml: string | null = null;

  const articles = extractBalancedBlocks(cleaned, 'article', 20);
  if (articles.length > 0) {
    let bestScore = -Infinity;
    for (const blk of articles) {
      const s = scoreContentBlock(blk.openTag, blk.innerHtml);
      if (s > bestScore) {
        bestScore = s;
        selectedHtml = blk.innerHtml;
      }
    }
  }

  if (!selectedHtml || stripHtmlToText(selectedHtml).length < 80) {
    const mains = extractBalancedBlocks(cleaned, 'main', 10);
    if (mains.length > 0) {
      let bestScore = -Infinity;
      for (const blk of mains) {
        const s = scoreContentBlock(blk.openTag, blk.innerHtml);
        if (s > bestScore) {
          bestScore = s;
          selectedHtml = blk.innerHtml;
        }
      }
    }
  }

  if (!selectedHtml || stripHtmlToText(selectedHtml).length < 80) {
    const sections = [
      ...extractBalancedBlocks(cleaned, 'section', 30),
      ...extractBalancedBlocks(cleaned, 'div', 60),
    ];
    let bestScore = 100;
    for (const blk of sections) {
      const s = scoreContentBlock(blk.openTag, blk.innerHtml);
      if (s > bestScore) {
        bestScore = s;
        selectedHtml = blk.innerHtml;
      }
    }
  }

  if (!selectedHtml || stripHtmlToText(selectedHtml).length < 40) {
    selectedHtml = cleaned;
  }

  // Strip navigation/sidebar/chrome/media tags from the selected container
  const beforeChromeStrip = selectedHtml;
  for (const tag of [
    'nav',
    'aside',
    'footer',
    'header',
    'form',
    'iframe',
    'script',
    'style',
    'noscript',
    'video',
    'audio',
  ]) {
    selectedHtml = stripBalancedTag(selectedHtml, tag);
  }
  if (stripHtmlToText(selectedHtml).length < 40 && stripHtmlToText(beforeChromeStrip).length >= 40) {
    // Preserve prose if the page placed its whole body inside <header>
    selectedHtml = beforeChromeStrip;
    for (const tag of [
      'nav',
      'aside',
      'footer',
      'form',
      'iframe',
      'script',
      'style',
      'noscript',
      'video',
      'audio',
    ]) {
      selectedHtml = stripBalancedTag(selectedHtml, tag);
    }
  }

  // Strip "View original image" / "View dithered image" toggles BEFORE final sanitization
  selectedHtml = stripImageToggleControls(selectedHtml);

  // Strictly sanitize reader HTML & resolve relative href/src against canonicalUrl
  let contentHtml = sanitizeHtml(selectedHtml, {
    allowedTags: [
      'p',
      'br',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'blockquote',
      'pre',
      'code',
      'ul',
      'ol',
      'li',
      'a',
      'strong',
      'b',
      'em',
      'i',
      'u',
      's',
      'del',
      'mark',
      'sup',
      'sub',
      'hr',
      'img',
      'figure',
      'figcaption',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
      'dl',
      'dt',
      'dd',
      'abbr',
      'cite',
      'q',
      'small',
      'span',
      'div',
    ],
    allowedAttributes: {
      a: ['href', 'title', 'rel', 'target'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
      code: ['class'],
      pre: ['class'],
      blockquote: ['cite'],
      abbr: ['title'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: {
      img: ['http', 'https'],
      a: ['http', 'https', 'mailto'],
    },
    transformTags: {
      a: (_tagName, attribs) => {
        const href = attribs.href ? attribs.href.trim() : '';
        if (!href) return { tagName: 'span', attribs: {} };
        if (/^mailto:/i.test(href)) {
          return {
            tagName: 'a',
            attribs: { href, ...(attribs.title ? { title: attribs.title } : {}) },
          };
        }
        const resolved = resolveHttpUrl(href, canonicalUrl);
        if (!resolved) return { tagName: 'span', attribs: {} };
        return {
          tagName: 'a',
          attribs: {
            href: resolved,
            rel: 'noopener noreferrer',
            target: '_blank',
            ...(attribs.title ? { title: attribs.title } : {}),
          },
        };
      },
      img: (_tagName, attribs) => {
        const resolved = resolveHttpUrl(attribs.src, canonicalUrl);
        if (!resolved) return { tagName: 'span', attribs: {} };
        const cleanAttribs: Record<string, string> = { src: resolved };
        if (attribs.alt) cleanAttribs.alt = attribs.alt;
        if (attribs.title) cleanAttribs.title = attribs.title;
        if (attribs.width && /^\d{2,4}$/.test(attribs.width)) cleanAttribs.width = attribs.width;
        if (attribs.height && /^\d{2,4}$/.test(attribs.height)) cleanAttribs.height = attribs.height;
        return { tagName: 'img', attribs: cleanAttribs };
      },
    },
  }).trim();

  // Strip duplicate leading <h1>/<h2> matching the article title (including after hero images) and boilerplate promo lines
  contentHtml = stripLeadingDuplicateHeading(contentHtml, title, [
    rawPageTitle,
    options.fallbackTitle || '',
  ]);
  contentHtml = stripBoilerplatePromoBlocks(contentHtml);

  const plainText = decodeHtmlEntities(stripHtmlToText(contentHtml));
  const words = plainText ? plainText.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;

  const substantiveParagraphs = (contentHtml.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || []).filter(
    p => stripHtmlToText(p).length >= 40
  ).length;

  const titleCheckText = `${title} ${options.fallbackTitle || ''}`;
  const isInteractiveApp =
    wordCount < 80 ||
    (wordCount < 140 &&
      (TOOL_TITLE_RE.test(titleCheckText) || APP_UI_SCAFFOLDING_RE.test(plainText))) ||
    (wordCount < 160 && interactiveControlCount >= 3) ||
    (interactiveControlCount >= 6 && substantiveParagraphs < 3) ||
    (scriptCount >= 3 && wordCount < 100);

  const metaExcerpt =
    metaMap.get('description') ||
    metaMap.get('og:description') ||
    metaMap.get('twitter:description') ||
    null;
  const fallbackExcerpt = (options.fallbackExcerpt || '').trim() || null;

  if (isInteractiveApp) {
    return {
      canonicalUrl,
      domain,
      title,
      byline,
      siteName,
      siteUrl,
      publishedAt,
      excerpt:
        (metaExcerpt && metaExcerpt.trim().slice(0, 360)) ||
        (fallbackExcerpt && fallbackExcerpt.slice(0, 360)) ||
        null,
      imageUrl,
      contentHtml: '',
      wordCount: 0,
      readingMinutes: 0,
      feedUrl,
      feedTitle,
      isInteractiveApp: true,
      craft: {
        htmlBytes,
        scriptCount,
        trackerCount,
        hasRss: Boolean(feedUrl),
      },
    };
  }

  const readingMinutes = Math.max(1, Math.round(wordCount / 225));
  const excerpt =
    (metaExcerpt && metaExcerpt.trim().slice(0, 360)) ||
    (fallbackExcerpt && fallbackExcerpt.slice(0, 360)) ||
    (plainText ? plainText.slice(0, 260) : null);

  return {
    canonicalUrl,
    domain,
    title,
    byline,
    siteName,
    siteUrl,
    publishedAt,
    excerpt,
    imageUrl,
    contentHtml,
    wordCount,
    readingMinutes,
    feedUrl,
    feedTitle,
    isInteractiveApp: false,
    craft: {
      htmlBytes,
      scriptCount,
      trackerCount,
      hasRss: Boolean(feedUrl),
    },
  };
}

async function sniffRssSinceYear(
  feedUrl: string
): Promise<{ year: number | null; feedTitle: string | null }> {
  const cached = getCached(rssSinceYearCache, feedUrl);
  if (cached) return cached;

  try {
    const response = await safeFetch(feedUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
      timeoutMs: RSS_SNIFF_TIMEOUT_MS,
      maxBytes: RSS_SNIFF_MAX_BYTES,
    });

    if (!response.ok) {
      const miss = { year: null, feedTitle: null };
      setCached(rssSinceYearCache, feedUrl, miss, RSS_YEAR_CACHE_TTL_MS, RSS_YEAR_CACHE_MAX_ENTRIES);
      return miss;
    }

    const xml = await response.text();
    const parsed = await rssParser.parseString(xml);
    let oldestYear: number | null = null;
    for (const item of parsed.items || []) {
      const iso = safeIsoDate(item.isoDate || item.pubDate);
      if (!iso) continue;
      const yr = new Date(iso).getUTCFullYear();
      if (oldestYear === null || yr < oldestYear) {
        oldestYear = yr;
      }
    }
    const feedTitle = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : null;
    const val = { year: oldestYear, feedTitle };
    setCached(rssSinceYearCache, feedUrl, val, RSS_YEAR_CACHE_TTL_MS, RSS_YEAR_CACHE_MAX_ENTRIES);
    return val;
  } catch {
    return { year: null, feedTitle: null };
  }
}

/**
 * Fetch an external article via `safeFetch`, extract clean sanitized reader HTML,
 * compute deterministic page-craft telemetry, and attach provenance badges.
 */
export async function readExternalArticle(
  userId: string,
  rawUrl: string,
  options: ReadExternalArticleOptions = {}
): Promise<ExternalArticleReadResult> {
  const trimmed = rawUrl.trim();
  const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  const response = await safeFetch(normalizedUrl, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    },
    timeoutMs: READER_TIMEOUT_MS,
    maxBytes: READER_MAX_BYTES,
  });

  if (!response.ok) {
    const status = response.status;
    let explanation: string;
    if (status === 403) {
      explanation = `This site blocked automated reading (HTTP 403). Open the original page to read it directly.`;
    } else if (status === 404 || status === 410) {
      explanation = `This page could not be found at the origin (HTTP ${status}).`;
    } else if (status === 429) {
      explanation = `This site is rate-limiting requests right now (HTTP 429). Try again shortly or open the original page.`;
    } else if (status >= 500) {
      explanation = `The origin site returned a server error (HTTP ${status}). Try opening the original page.`;
    } else {
      explanation = `Failed to fetch article: HTTP ${status}${response.statusText ? ` ${response.statusText}` : ''}`;
    }
    throw new ExternalArticleError(
      explanation,
      status >= 500 ? 502 : 422,
      'UPSTREAM_HTTP_ERROR',
      status
    );
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (
    contentType &&
    !contentType.includes('text/html') &&
    !contentType.includes('application/xhtml+xml') &&
    !contentType.includes('text/plain')
  ) {
    throw new ExternalArticleError(
      `Unsupported content type for reader: ${contentType.split(';')[0]}`,
      422,
      'UNSUPPORTED_CONTENT_TYPE'
    );
  }

  const rawHtml = await response.text();
  const extracted = extractReadableArticleFromHtml(rawHtml, normalizedUrl, options);

  const [userSubs, smallwebMap, communityFootnotes] = await Promise.all([
    prisma.subscription.findMany({
      where: { userId },
      include: { feed: { select: { id: true, url: true, siteUrl: true, title: true } } },
    }),
    lookupSmallWebDomains([extracted.domain]),
    extractCommunityFootnotes(userId).catch(() => []),
  ]);

  const subscribedFeedIds = userSubs.map(s => s.feedId);
  const vouchersMap = await lookupNeighborhoodVouchers([extracted.domain], subscribedFeedIds);
  const dirEntry = findExactDirectoryEntry(extracted.domain);
  const swEntry = smallwebMap.get(extracted.domain);

  let feedUrl = extracted.feedUrl || swEntry?.feedUrl || dirEntry?.url || null;
  let feedTitle = extracted.feedTitle || swEntry?.title || dirEntry?.title || null;

  // Check if any local RSS feed matches this domain when HTML didn't advertise an RSS <link>
  if (!feedUrl) {
    const localFeed = await prisma.feed.findFirst({
      where: {
        AND: [
          NOT_CLIP_FEED,
          {
            OR: [
              { siteUrl: { contains: extracted.domain } },
              { url: { contains: extracted.domain } },
            ],
          },
        ],
      },
      select: { url: true, title: true, siteUrl: true },
    });
    if (localFeed) {
      const localHost = normalizeSmallWebDomain(localFeed.siteUrl || localFeed.url);
      if (localHost === extracted.domain) {
        feedUrl = localFeed.url;
        feedTitle = feedTitle || localFeed.title;
      }
    }
  }

  // Optional 3s cached RSS sniff to detect verified multi-year feed history (never fails article read)
  let rssSinceYear: number | null = null;
  if (feedUrl && env.NODE_ENV !== 'test') {
    const sniffed = await sniffRssSinceYear(feedUrl);
    rssSinceYear = verifyRssSinceYear(sniffed.year);
    if (!feedTitle && sniffed.feedTitle) {
      feedTitle = sniffed.feedTitle;
    }
  }

  // Determine subscription state
  const feedUrlKey = feedUrl ? canonicalizeArticleUrl(feedUrl) : null;
  const domainRoot = getRegistrableDomain(extracted.domain);
  const isSubscribed = userSubs.some(sub => {
    if (feedUrlKey && canonicalizeArticleUrl(sub.feed.url) === feedUrlKey) return true;
    const sh = normalizeSmallWebDomain(sub.feed.siteUrl);
    const fh = normalizeSmallWebDomain(sub.feed.url);
    if (sh === extracted.domain || fh === extracted.domain) return true;
    if (domainRoot && !MULTI_TENANT_ROOTS.has(domainRoot)) {
      if (sh && getRegistrableDomain(sh) === domainRoot) return true;
    }
    return false;
  });

  const hasRss = Boolean(feedUrl);
  const craft: PageCraftMetrics = {
    htmlBytes: extracted.craft.htmlBytes,
    scriptCount: extracted.craft.scriptCount,
    trackerCount: extracted.craft.trackerCount,
    hasRss,
    rssSinceYear,
  };

  // Assemble deterministic provenance + craft receipt badges
  const badges: ProvenanceBadge[] = [];
  if (swEntry) {
    badges.push({ kind: 'smallweb', label: 'Kagi Small Web' });
  }

  const vouchers = vouchersMap.get(extracted.domain);
  if (vouchers && vouchers.length > 0) {
    badges.push({
      kind: 'blogroll',
      label: formatBlogrollVoucherLabel(vouchers),
      detail: vouchers.join(', '),
    });
  }

  const matchingFootnote = communityFootnotes.find(
    fn => normalizeSmallWebDomain(fn.siteUrl || fn.url) === extracted.domain
  );
  if (matchingFootnote) {
    const memberNames = matchingFootnote.citedBy
      .filter(c => !c.userId.startsWith('feed:'))
      .map(c => c.username);
    if (memberNames.length > 0) {
      badges.push({
        kind: 'footnote',
        label: `Cited by ${memberNames
          .slice(0, 2)
          .map(u => `@${u}`)
          .join(', ')}`,
        detail: `${matchingFootnote.citedCount} ${matchingFootnote.citedCount === 1 ? 'citation' : 'citations'}`,
      });
    }
  }

  const kb = Math.max(1, Math.round(craft.htmlBytes / 1024));
  badges.push({
    kind: 'craft',
    label: `${kb} KB HTML · ${craft.trackerCount} ${craft.trackerCount === 1 ? 'tracker' : 'trackers'}`,
    detail: `${craft.scriptCount} ${craft.scriptCount === 1 ? 'script' : 'scripts'}`,
  });

  if (hasRss) {
    badges.push({
      kind: 'rss',
      label: rssSinceYear ? `RSS since ${rssSinceYear}` : 'RSS feed',
      detail: feedUrl || undefined,
    });
  }

  return {
    url: normalizedUrl,
    canonicalUrl: extracted.canonicalUrl,
    domain: extracted.domain,
    title: extracted.title,
    byline: extracted.byline,
    siteName: extracted.siteName,
    siteUrl: extracted.siteUrl,
    publishedAt: extracted.publishedAt,
    excerpt: extracted.excerpt,
    imageUrl: extracted.imageUrl ?? null,
    contentHtml: extracted.contentHtml,
    wordCount: extracted.wordCount,
    readingMinutes: extracted.readingMinutes,
    feedUrl,
    feedTitle,
    isSubscribed,
    isInteractiveApp: extracted.isInteractiveApp,
    craft,
    badges: sortAndDedupeBadges(badges),
  };
}
