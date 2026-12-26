import { resolvePublicUrl } from '../utils/safeFetch';
import { prisma } from '../config/database';
import { prohibitedContent } from './contentPolicy';
import { ExternalArticleError, readExternalArticle } from './humanWebService';
import { clipFeedUrlForDomain, isClipFeedUrl } from '../utils/clipFeed';

export class LinkClipError extends Error {
  statusCode: number;
  code: string;
  upstreamStatus?: number;

  constructor(message: string, statusCode = 422, code = 'LINK_CLIP_FAILED', upstreamStatus?: number) {
    super(message);
    this.name = 'LinkClipError';
    this.statusCode = statusCode;
    this.code = code;
    this.upstreamStatus = upstreamStatus;
  }
}

export interface ClipLinkOptions {
  fallbackTitle?: string;
  fallbackExcerpt?: string;
}

export interface ClippedArticleResult {
  article: {
    id: string;
    feedId: string;
    title: string;
    excerpt: string | null;
    content: string;
    url: string;
    imageUrl: string | null;
    author: string | null;
    publishedAt: Date | null;
    feed: {
      id: string;
      title: string;
      url: string;
      siteUrl: string | null;
    };
  };
  created: boolean;
  domain: string;
  hasRss: boolean;
  feedUrl: string | null;
  feedTitle: string | null;
  isInteractiveApp: boolean;
  readerUnavailable: boolean;
}

/**
 * Normalize and validate an external HTTP(S) URL.
 * Enforces the "no posts without a page" rule: bare text, non-HTTP schemes,
 * and synthetic `clip://` URLs are rejected before any network fetch.
 */
export function normalizeClipUrl(rawUrl: string): { normalizedUrl: string; domain: string; origin: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\s\\\u0000-\u001f]/.test(trimmed)) {
    throw new LinkClipError('Enter a valid web address (e.g. https://example.com/post).', 400, 'INVALID_URL');
  }

  // Reject explicit non-HTTP(S) schemes before prepending https://
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    throw new LinkClipError('Only public HTTP(S) web links can be shared.', 400, 'INVALID_SCHEME');
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new LinkClipError('Enter a valid web address (e.g. https://example.com/post).', 400, 'INVALID_URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new LinkClipError('Only public HTTP(S) web links can be shared.', 400, 'INVALID_SCHEME');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || !hostname.includes('.')) {
    throw new LinkClipError('Enter a full web address with a domain name.', 400, 'INVALID_HOST');
  }

  // Strip fragment for canonical storage (hash anchors point to sections of the same page)
  parsed.hash = '';
  const normalizedUrl = parsed.toString();
  const domain = hostname.replace(/^www\./, '');

  return { normalizedUrl, domain, origin: `${parsed.protocol}//${parsed.host}/` };
}

function buildUrlLookupCandidates(urls: Array<string | null | undefined>): string[] {
  const set = new Set<string>();
  for (const raw of urls) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    set.add(trimmed);
    try {
      const u = new URL(trimmed);
      u.hash = '';
      const clean = u.toString();
      set.add(clean);
      if (clean.endsWith('/') && u.pathname !== '/') {
        set.add(clean.slice(0, -1));
      } else if (!clean.endsWith('/') && !u.search) {
        set.add(`${clean}/`);
      }
    } catch {
      // ignore unparseable variant
    }
  }
  return Array.from(set);
}

function isPublicHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !isClipFeedUrl(url);
  } catch {
    return false;
  }
}

async function findOrCreateTargetFeed(params: {
  feedUrl: string | null;
  feedTitle: string | null;
  siteName: string;
  siteUrl: string;
  domain: string;
}): Promise<{ id: string; title: string; url: string; siteUrl: string | null }> {
  const hasRealFeed = isPublicHttpUrl(params.feedUrl);
  const targetUrl = hasRealFeed ? params.feedUrl! : clipFeedUrlForDomain(params.domain);
  const targetTitle = hasRealFeed
    ? (params.feedTitle || params.siteName || params.domain).trim().slice(0, 200)
    : params.domain;
  const targetDescription = hasRealFeed ? null : `Shared links from ${params.domain}`;

  const existing = await prisma.feed.findUnique({
    where: { url: targetUrl },
    select: { id: true, title: true, url: true, siteUrl: true },
  });
  if (existing) return existing;

  try {
    return await prisma.feed.create({
      data: {
        url: targetUrl,
        title: targetTitle,
        description: targetDescription,
        siteUrl: params.siteUrl || `https://${params.domain}/`,
      },
      select: { id: true, title: true, url: true, siteUrl: true },
    });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const raced = await prisma.feed.findUnique({
        where: { url: targetUrl },
        select: { id: true, title: true, url: true, siteUrl: true },
      });
      if (raced) return raced;
    }
    throw err;
  }
}

/**
 * Fetch, sanitize, and persist a single web page as an `Article` so it can be shared,
 * read, highlighted, and discussed in `Friends` even when the site has no RSS feed.
 *
 * - If the URL already exists in `articles` (from an RSS subscription or a prior clip),
 *   reuses that article so everyone discussing the page lands in one thread.
 * - If the page advertises an RSS/Atom feed, attaches the article to that feed (unsubscribed,
 *   so the poller stays idle until someone subscribes, while friends get 1-click Preview feed).
 * - If the page has no RSS feed, attaches the article to a non-polled `clip://<domain>` feed.
 */
export async function clipExternalLink(
  userId: string,
  rawUrl: string,
  options: ClipLinkOptions = {}
): Promise<ClippedArticleResult> {
  const { normalizedUrl, domain, origin } = normalizeClipUrl(rawUrl);

  // Even a previously clipped page may now redirect to an unsafe destination.
  // Always run the reader's pinned, redirect-checked fetch before reusing it.
  if (prohibitedContent(`${normalizedUrl} ${options.fallbackTitle || ''} ${options.fallbackExcerpt || ''}`)) {
    throw new LinkClipError('This link conflicts with the community content rules.', 422, 'CONTENT_PROHIBITED');
  }

  let title = (options.fallbackTitle || '').trim();
  let excerpt: string | null = (options.fallbackExcerpt || '').trim() || null;
  let contentHtml = '';
  let author: string | null = null;
  let imageUrl: string | null = null;
  let publishedAt: Date | null = null;
  let canonicalUrl = normalizedUrl;
  let resolvedDomain = domain;
  let siteName = domain;
  let siteUrl = origin;
  let feedUrl: string | null = null;
  let feedTitle: string | null = null;
  let isInteractiveApp = false;
  let readerUnavailable = false;

  try {
    const readRes = await readExternalArticle(userId, normalizedUrl);
    // Canonical metadata is page-supplied and may point outside the fetched site.
    if (readRes.canonicalUrl && readRes.canonicalUrl !== normalizedUrl) {
      await resolvePublicUrl(readRes.canonicalUrl);
    }
    canonicalUrl = readRes.canonicalUrl || normalizedUrl;
    resolvedDomain = readRes.domain || domain;
    const extractedTitle = readRes.title?.trim();
    if (extractedTitle && extractedTitle !== resolvedDomain && extractedTitle !== canonicalUrl) {
      title ||= extractedTitle;
    } else {
      readerUnavailable = true;
    }
    if (prohibitedContent(`${canonicalUrl} ${extractedTitle || ''}`)) {
      throw new LinkClipError('This link conflicts with the community content rules.', 422, 'CONTENT_PROHIBITED');
    }
    excerpt = (readRes.excerpt || excerpt || '').trim().slice(0, 1000) || null;
    contentHtml = readRes.contentHtml || '';
    author = readRes.byline || null;
    imageUrl = readRes.imageUrl || null;
    siteName = readRes.siteName || resolvedDomain;
    siteUrl = readRes.siteUrl || origin;
    feedUrl = isPublicHttpUrl(readRes.feedUrl) ? readRes.feedUrl : null;
    feedTitle = readRes.feedTitle || null;
    isInteractiveApp = Boolean(readRes.isInteractiveApp || !contentHtml.trim());
    readerUnavailable ||= isInteractiveApp;
    if (readRes.publishedAt) {
      const parsedDate = new Date(readRes.publishedAt);
      if (!Number.isNaN(parsedDate.getTime())) publishedAt = parsedDate;
    }
  } catch (err) {
    if (err instanceof LinkClipError) throw err;
    if (err instanceof ExternalArticleError) {
      const status = err.upstreamStatus ?? 0;
      const unavailable = err.code === 'UNSUPPORTED_CONTENT_TYPE' ||
        (err.code === 'UPSTREAM_HTTP_ERROR' && ([401, 403, 429].includes(status) || status >= 500));
      if (!unavailable) throw new LinkClipError(err.message, err.statusCode, err.code, err.upstreamStatus);
    } else if (!(err instanceof Error && err.message === 'Outbound request timed out')) {
      // DNS timeouts, unsafe redirects and other validation errors must fail closed.
      throw new LinkClipError(err instanceof Error ? err.message : 'Could not fetch this link.', 422, 'FETCH_FAILED');
    }
    readerUnavailable = true;
    isInteractiveApp = true;
  }

  const path = new URL(normalizedUrl).pathname.replace(/\/+$/, '');
  title = (title || domain + path).slice(0, 400);
  if (prohibitedContent(`${title} ${excerpt || ''} ${contentHtml}`)) {
    throw new LinkClipError('This link conflicts with the community content rules.', 422, 'CONTENT_PROHIBITED');
  }

  // Deduplicate against the resolved canonical URL (handles redirects / trailing slashes)
  const postCandidates = buildUrlLookupCandidates([canonicalUrl, normalizedUrl]);
  const existingPost = await prisma.article.findFirst({
    where: { url: { in: postCandidates } },
    include: {
      feed: { select: { id: true, title: true, url: true, siteUrl: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  if (existingPost) {
    if (prohibitedContent(`${existingPost.title} ${existingPost.excerpt || ''} ${existingPost.content || ''}`)) {
      throw new LinkClipError('This link conflicts with the community content rules.', 422, 'CONTENT_PROHIBITED');
    }
    const existingHasRss = !isClipFeedUrl(existingPost.feed.url);
    return {
      article: existingPost,
      created: false,
      domain: resolvedDomain,
      hasRss: existingHasRss,
      feedUrl: existingHasRss ? existingPost.feed.url : null,
      feedTitle: existingHasRss ? existingPost.feed.title : null,
      isInteractiveApp: !existingPost.content.trim(),
      readerUnavailable,
    };
  }

  const targetFeed = await findOrCreateTargetFeed({
    feedUrl,
    feedTitle,
    siteName,
    siteUrl,
    domain: resolvedDomain,
  });

  const guid = canonicalUrl;
  let article;
  try {
    article = await prisma.article.create({
      data: {
        feedId: targetFeed.id,
        guid,
        title: title || resolvedDomain,
        content: contentHtml,
        excerpt,
        author,
        url: canonicalUrl,
        imageUrl,
        publishedAt: publishedAt ?? new Date(),
      },
      include: {
        feed: { select: { id: true, title: true, url: true, siteUrl: true } },
      },
    });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const raced = await prisma.article.findUnique({
        where: { feedId_guid: { feedId: targetFeed.id, guid } },
        include: {
          feed: { select: { id: true, title: true, url: true, siteUrl: true } },
        },
      });
      if (raced) {
        return {
          article: raced,
          created: false,
          domain: resolvedDomain,
          hasRss: Boolean(feedUrl),
          feedUrl,
          feedTitle,
          isInteractiveApp,
          readerUnavailable,
        };
      }
    }
    throw err;
  }

  return {
    article,
    created: true,
    domain: resolvedDomain,
    hasRss: Boolean(feedUrl),
    feedUrl,
    feedTitle,
    isInteractiveApp,
    readerUnavailable,
  };
}
