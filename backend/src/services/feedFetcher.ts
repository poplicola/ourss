import { safeFetch } from '../utils/safeFetch';
import Parser from 'rss-parser';
import sanitizeHtml from 'sanitize-html';

const USER_AGENT = 'ourss RSS Reader/1.0';
const FETCH_TIMEOUT_MS = 20_000;

const parser = new Parser({
  timeout: 10000,
  headers: {
    'User-Agent': USER_AGENT,
  },
});

/**
 * rss-parser occasionally hands back an object (e.g. `{ _: 'text', $: {...} }`)
 * instead of a string for title/author. Coerce so template literals and
 * Prisma writes never see a non-primitive.
 */
function safeHttpUrl(raw: string | undefined | null, base?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = base ? new URL(raw, base) : new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // ignore invalid URL
  }
  return undefined;
}

function parseOptionalDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const d = new Date(String(value));
  return isNaN(d.getTime()) ? undefined : d;
}

function textOf(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj._ === 'string') return obj._;
    if (typeof obj['#text'] === 'string') return obj['#text'] as string;
    if (typeof obj.value === 'string') return obj.value as string;
    return '';
  }
  return String(value);
}

/**
 * Try to fetch a favicon URL for a given site
 * Checks common favicon locations and HTML link tags
 */
async function fetchFaviconUrl(siteUrl: string): Promise<string | undefined> {
  if (!siteUrl) return undefined;

  try {
    const url = new URL(siteUrl);
    const baseUrl = `${url.protocol}//${url.host}`;

    // First, try to fetch the HTML and look for favicon link tags
    try {
      const response = await safeFetch(siteUrl, {
        headers: { 'User-Agent': 'ourss RSS Reader/1.0' },
        upgradeHttpDowngrade: true,
        timeoutMs: 5000, maxBytes: 1024 * 1024,
      });

      if (response.ok) {
        const html = await response.text();

        // Linear-time bounded <link> tag scan (avoids quadratic ReDoS on untrusted HTML)
        const tagRegex = /<link\b[^>]{1,2048}>/gi;
        let tagMatch;
        let appleTouchIcon: string | undefined;

        while ((tagMatch = tagRegex.exec(html)) !== null) {
          const tag = tagMatch[0];
          const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
          const rel = (relMatch?.[1] || relMatch?.[2] || '').trim().toLowerCase();
          if (rel !== 'icon' && rel !== 'shortcut icon' && rel !== 'apple-touch-icon') continue;

          const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
          const resolved = safeHttpUrl(hrefMatch?.[1] || hrefMatch?.[2], siteUrl);
          if (!resolved) continue;

          if (rel === 'icon' || rel === 'shortcut icon') {
            return resolved;
          }
          if (!appleTouchIcon) appleTouchIcon = resolved;
        }

        if (appleTouchIcon) return appleTouchIcon;
      }
    } catch (e) {
      // Ignore errors fetching HTML, fall back to default locations
    }

    // Try common favicon locations
    const commonPaths = [
      '/favicon.ico',
      '/favicon.png',
      '/apple-touch-icon.png',
      '/apple-touch-icon-precomposed.png',
    ];

    for (const path of commonPaths) {
      try {
        const faviconUrl = `${baseUrl}${path}`;
        const response = await safeFetch(faviconUrl, {
          method: 'HEAD',
          headers: { 'User-Agent': 'ourss RSS Reader/1.0' },
          timeoutMs: 3000,
        });

        if (response.ok) {
          const contentType = response.headers.get('content-type');
          // Accept image types or no content-type (some servers don't set it for favicons)
          if (!contentType || contentType.includes('image') || contentType.includes('icon')) {
            return faviconUrl;
          }
        }
      } catch (e) {
        // Try next path
      }
    }

    return undefined;
  } catch (e) {
    console.error('Error fetching favicon:', e);
    return undefined;
  }
}

export interface FeedArticle {
  guid: string;
  title: string;
  content: string;
  excerpt?: string;
  author?: string;
  url: string;
  imageUrl?: string;
  publishedAt?: Date;
}

export interface FeedData {
  title: string;
  description?: string;
  siteUrl?: string;
  imageUrl?: string;
  articles: FeedArticle[];
}

/**
 * Sanitize HTML content to prevent XSS attacks
 */
function sanitizeContent(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(['img', 'figure', 'figcaption']),
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      img: ['src', 'alt', 'title', 'width', 'height'],
      a: ['href', 'title', 'target', 'rel'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
  });
}

/**
 * Extract first image from HTML content
 */
function extractImageUrl(html: string): string | undefined {
  const imgMatch = html.match(/<img[^>]+src="([^">]+)"/);
  return imgMatch ? imgMatch[1] : undefined;
}

export interface ConditionalHeaders {
  etag?: string | null;
  lastModified?: string | null;
}

export type FeedFetchResult =
  | { notModified: true }
  | { notModified: false; data: FeedData; etag: string | null; lastModified: string | null };

/**
 * Turn parsed rss-parser output into our FeedData shape.
 */
async function buildFeedData(url: string, feed: Parser.Output<Record<string, unknown>>): Promise<FeedData> {
  const articles: FeedArticle[] = (feed.items || []).map(item => {
    const raw = item as Record<string, unknown>;
    // Try multiple content fields in order of preference
    const rawContent = raw['content:encoded'] ||  // RSS 2.0 full content
                      raw.content ||              // Atom content
                      raw.description ||          // RSS description (often full content)
                      item.contentSnippet ||      // Parsed snippet
                      item.summary ||             // Atom summary
                      '';

    const content = sanitizeContent(textOf(rawContent) || String(rawContent));
    const excerpt = textOf(item.contentSnippet || item.summary || '');
    const title = textOf(item.title) || 'Untitled';
    const author = textOf(raw.creator || item.creator || raw.author) || undefined;
    const enclosure = raw.enclosure as { url?: string } | undefined;

    return {
      guid: textOf(item.guid) || textOf(item.link) || textOf(raw.id) || `${url}-${title || Date.now()}`,
      title,
      content,
      excerpt: excerpt.substring(0, 500),
      author,
      url: safeHttpUrl(textOf(item.link), url) || url,
      imageUrl: safeHttpUrl(enclosure?.url, url) || safeHttpUrl(extractImageUrl(content), url),
      publishedAt: parseOptionalDate(item.pubDate) || parseOptionalDate(raw.isoDate),
    };
  });

  // Get image URL - try feed image first, then fetch favicon as fallback
  const safeSiteUrl = safeHttpUrl(feed.link, url);
  let imageUrl = safeHttpUrl(feed.image?.url, safeSiteUrl || url);
  if (!imageUrl && safeSiteUrl) {
    imageUrl = await fetchFaviconUrl(safeSiteUrl);
  }

  return {
    title: textOf(feed.title) || 'Untitled Feed',
    description: textOf(feed.description) || undefined,
    siteUrl: safeSiteUrl,
    imageUrl,
    articles,
  };
}

/**
 * Fetch a feed with conditional GET. Sends If-None-Match / If-Modified-Since
 * when we have them; a 304 comes back as { notModified: true } without parsing.
 */
export async function fetchFeedConditional(url: string, conditional: ConditionalHeaders = {}): Promise<FeedFetchResult> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
  };
  if (conditional.etag) headers['If-None-Match'] = conditional.etag;
  if (conditional.lastModified) headers['If-Modified-Since'] = conditional.lastModified;

  const response = await safeFetch(url, {
    headers,
    upgradeHttpDowngrade: true,
    timeoutMs: FETCH_TIMEOUT_MS,
  });

  if (response.status === 304) {
    return { notModified: true };
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  }

  const body = await response.text();
  const feed = await parser.parseString(body);
  const data = await buildFeedData(url, feed);

  return {
    notModified: false,
    data,
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified'),
  };
}

/**
 * Fetch and parse an RSS/Atom feed (unconditional). Used when adding a feed,
 * refreshing on demand, and validating URLs.
 */
export async function fetchFeed(url: string): Promise<FeedData> {
  try {
    const result = await fetchFeedConditional(url);
    if (result.notModified) {
      // Can't happen without conditional headers, but keep the type honest.
      throw new Error('Unexpected 304 without conditional headers');
    }
    return result.data;
  } catch (error) {
    console.error(`Failed to fetch feed ${url}:`, error instanceof Error ? error.message : error);
    throw new Error(`Failed to fetch feed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}
