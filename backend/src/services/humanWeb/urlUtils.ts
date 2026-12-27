import crypto from 'node:crypto';
import {
  indieDirectory,
  getRegistrableDomain,
  IndieDirectoryEntry,
} from '../../data/indieDirectory';
import { normalizeSmallWebDomain } from '../smallwebService';
import { BADGE_ORDER, ProvenanceBadge, SLOP_DOMAINS } from './types';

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

export function findExactDirectoryEntry(domainOrUrl: string): IndieDirectoryEntry | undefined {
  const host = normalizeSmallWebDomain(domainOrUrl);
  return host ? EXACT_DIRECTORY_BY_HOST.get(host) : undefined;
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

export function stableArticleId(canonicalKey: string): string {
  return `hw_${crypto.createHash('sha1').update(canonicalKey).digest('hex').slice(0, 16)}`;
}

export function formatBlogrollVoucherLabel(feedNames: string[]): string {
  const clean = Array.from(new Set(feedNames.map(n => n.trim()).filter(Boolean)));
  if (clean.length === 0) return 'Linked by feeds you follow';
  if (clean.length === 1) return `Linked by ${clean[0]}`;
  if (clean.length === 2) return `Linked by ${clean[0]}, ${clean[1]}`;
  return `Linked by ${clean[0]}, ${clean[1]} +${clean.length - 2} more`;
}

export function safeIsoDate(value: unknown): string | null {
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

export function decodeHtmlEntities(text: string): string {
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

export function sortAndDedupeBadges(badges: ProvenanceBadge[]): ProvenanceBadge[] {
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

export function extractAttr(tag: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = re.exec(tag);
  if (!m) return null;
  return decodeHtmlEntities((m[1] ?? m[2] ?? m[3] ?? '').trim());
}

/**
 * O(N) balanced-tag extractor returning inner HTML of top-level occurrences of `tagName`.
 */
export function extractBalancedBlocks(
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
