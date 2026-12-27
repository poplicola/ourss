import Parser from 'rss-parser';
import sanitizeHtml from 'sanitize-html';
import { NOT_CLIP_FEED } from '../../utils/clipFeed';
import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { safeFetch } from '../../utils/safeFetch';
import { getRegistrableDomain } from '../../data/indieDirectory';
import {
  extractCommunityFootnotes,
  stripHtmlToText,
} from '../discoveryService';
import {
  lookupSmallWebDomains,
  normalizeSmallWebDomain,
} from '../smallwebService';
import { lookupNeighborhoodVouchers } from '../blogrollService';
import {
  ExternalArticleError,
  ExternalArticleReadResult,
  ExtractedReadableArticle,
  KNOWN_TRACKER_PATTERNS,
  MULTI_TENANT_ROOTS,
  PageCraftMetrics,
  ProvenanceBadge,
  READER_MAX_BYTES,
  READER_TIMEOUT_MS,
  RSS_SNIFF_MAX_BYTES,
  RSS_SNIFF_TIMEOUT_MS,
  RSS_YEAR_CACHE_MAX_ENTRIES,
  RSS_YEAR_CACHE_TTL_MS,
  ReadExternalArticleOptions,
  USER_AGENT,
  getCached,
  rssSinceYearCache,
  setCached,
} from './types';
import {
  canonicalizeArticleUrl,
  decodeHtmlEntities,
  extractAttr,
  extractBalancedBlocks,
  findExactDirectoryEntry,
  formatBlogrollVoucherLabel,
  safeIsoDate,
  sortAndDedupeBadges,
} from './urlUtils';

const rssParser = new Parser({
  timeout: RSS_SNIFF_TIMEOUT_MS,
  headers: { 'User-Agent': USER_AGENT },
});

// ── Clean Outside-Article Reader + Deterministic Page-Craft Telemetry ────────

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

export async function sniffRssSinceYear(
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
