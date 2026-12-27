import { env } from '../../config/env';
import { safeFetch } from '../../utils/safeFetch';
import {
  extractCommunityFootnotes,
  stripHtmlToText,
} from '../discoveryService';
import {
  normalizeSmallWebDomain,
  searchSmallWebDomains,
} from '../smallwebService';
import { getNeighborhoodForUser } from '../blogrollService';
import {
  KAGI_SMALLWEB_ATOM_URL,
  LOCAL_NEIGHBORHOOD_POOL,
  LOCAL_SMALLWEB_ATOM_POOL,
  LOCAL_SMALLWEB_DIR_POOL,
  ProvenanceBadge,
  QUERY_STOP_WORDS,
  RawOpenWebCandidate,
  SEARCH_CACHE_MAX_ENTRIES,
  SEARCH_CACHE_TTL_MS,
  SMALLWEB_ATOM_CACHE_TTL_MS,
  SMALLWEB_ATOM_MAX_BYTES,
  SMALLWEB_ATOM_TIMEOUT_MS,
  SmallWebAtomEntry,
  UPSTREAM_MAX_BYTES,
  UPSTREAM_TIMEOUT_MS,
  USER_AGENT,
  getCached,
  getSmallWebAtomCache,
  setCached,
  setSmallWebAtomCache,
  upstreamCache,
} from './types';
import {
  canonicalizeArticleUrl,
  decodeHtmlEntities,
  extractAttr,
  extractBalancedBlocks,
  findExactDirectoryEntry,
  formatBlogrollVoucherLabel,
  isSlopUrl,
  safeIsoDate,
} from './urlUtils';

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

export async function fetchKagiSmallWebAtomEntries(): Promise<SmallWebAtomEntry[]> {
  const cached = getSmallWebAtomCache();
  if (cached && Date.now() <= cached.expiresAt) {
    return cached.value;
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
  setSmallWebAtomCache({
    value: entries,
    expiresAt: Date.now() + SMALLWEB_ATOM_CACHE_TTL_MS,
  });
  return entries;
}

export async function fetchLocalSmallWebCandidates(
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

export async function fetchLocalNeighborhoodCandidates(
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
