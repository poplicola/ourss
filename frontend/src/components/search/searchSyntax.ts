import type {
  DiscoveryCandidate,
  FeedCadence,
  OpenWebSearchResponse,
  OpenWebSourceFilter,
  SearchResponse,
} from '../../lib/api';
import type { RichInputElement } from '../../types/rich-input';

export const SCOPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'today', label: 'Last 24 hours' },
  { value: 'recent', label: '1–2 days ago' },
  { value: 'fading', label: '2–7 days ago' },
  { value: 'older', label: 'Older than 7 days' },
  { value: 'friends', label: 'Shared by friends' },
  { value: 'liked', label: 'Liked by you' },
  { value: 'unread', label: 'Unread' },
  { value: 'all', label: 'Everything' },
];

export const HAS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'comments', label: 'Has discussion' },
  { value: 'passage', label: 'Quoted passage' },
  { value: 'link', label: 'Cited link' },
  { value: 'share', label: 'Shared by a member' },
];

export const CADENCE_FACET_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'today', label: 'Daily Today stream' },
  { value: 'lens', label: 'Saved view only' },
  { value: 'digest', label: 'Sunday digest' },
];

export const IS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'unread', label: 'Unread' },
  { value: 'read', label: 'Already read' },
  { value: 'liked', label: 'Liked' },
];

export const OPEN_DATALISTS: Array<{ id: string; label: string }> = [
  { id: 'site', label: 'Add a site' },
  { id: 'url', label: 'Site or feed address' },
  { id: 'youtube', label: 'YouTube channel' },
  { id: 'mastodon', label: 'Mastodon handle' },
  { id: 'bluesky', label: 'Bluesky handle' },
  { id: 'podcast', label: 'Podcast' },
  { id: 'reddit', label: 'Subreddit' },
  { id: 'substack', label: 'Substack' },
  { id: 'github', label: 'GitHub repo or user' },
  { id: 'arxiv', label: 'arXiv topic' },
  { id: 'news', label: 'News topic' },
  { id: 'web', label: 'Human web (all)' },
  { id: 'smallweb', label: 'Kagi Small Web' },
  { id: 'arena', label: 'Are.na blocks & channels' },
  { id: 'scholar', label: 'OpenAlex papers' },
  { id: 'nearby', label: '2-hop blogroll graph' },
  { id: 'author', label: 'Author' },
];

export const QUICK_SYNTAX_HINTS: Array<{
  token: string;
  hint: string;
  family: 'library' | 'discover';
  immediate?: boolean;
}> = [
  { token: 'feed:', hint: 'Filter feed', family: 'library' },
  { token: 'from:', hint: 'By member', family: 'library' },
  { token: 'has:comments', hint: 'Discussed', family: 'library', immediate: true },
  { token: 'find:', hint: 'Find feeds', family: 'discover' },
  { token: 'site:', hint: 'Add a site', family: 'discover' },
  { token: 'cited:', hint: 'Footnotes', family: 'discover' },
  { token: 'readby:', hint: 'Member feeds', family: 'discover' },
  { token: 'smallweb:', hint: 'Small Web', family: 'discover' },
  { token: 'arena:', hint: 'Are.na', family: 'discover' },
  { token: 'scholar:', hint: 'Papers', family: 'discover' },
  { token: 'nearby:', hint: '2-hop graph', family: 'discover' },
];

export interface MergedDiscoveryRow {
  key: string;
  title: string;
  targetUrl: string;
  description: string | null;
  sourceBadge: string;
  cadenceLabel: string | null;
  metaText: string | null;
  isSubscribed: boolean;
  currentCadence: string | null;
}

export function parseOpenWebDirective(rawQuery: string): {
  explicitSource: OpenWebSourceFilter | null;
  cleanQuery: string;
} {
  const prefixMatch = rawQuery.match(/\b(web|smallweb|arena|scholar|nearby):/i);
  let explicitSource: OpenWebSourceFilter | null = null;
  if (prefixMatch) {
    const key = prefixMatch[1].toLowerCase();
    if (key === 'smallweb') explicitSource = 'smallweb';
    else if (key === 'arena') explicitSource = 'arena';
    else if (key === 'scholar') explicitSource = 'scholar';
    else if (key === 'nearby') explicitSource = 'neighborhood';
    else explicitSource = 'all';
  }

  const cleanQuery = rawQuery
    .replace(/(?:^|\s)-[a-z]+:(?:"[^"]*"|'[^']*'|\S+)/gi, ' ')
    .replace(/\b(?:in|has|is|cadence|feed|from|person|folder|readby|cited):(?:"[^"]*"|'[^']*'|\S+)/gi, ' ')
    .replace(/\b(?:web|smallweb|arena|scholar|nearby|find|topic|arxiv|news|podcast|site|url|author):/gi, '')
    .replace(/\b(?:AND|OR)\b/g, ' ')
    .replace(/["'()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { explicitSource, cleanQuery };
}

export function openWebSourceLabel(source: OpenWebSourceFilter | null): string {
  switch (source) {
    case 'smallweb':
      return 'Small Web';
    case 'marginalia':
      return 'Marginalia';
    case 'arena':
      return 'Are.na';
    case 'hn':
      return 'Discussions';
    case 'scholar':
      return 'Scholar';
    case 'neighborhood':
      return '2-Hop Graph';
    default:
      return 'Human Web';
  }
}

export function buildOpenWebDiscoverUrl(
  rawClean: string,
  source: OpenWebSourceFilter | null
): string {
  const params = new URLSearchParams();
  if (source === 'neighborhood') {
    params.set('tab', 'neighborhood');
  } else {
    params.set('tab', 'openweb');
    if (source && source !== 'all') {
      params.set('source', source);
    }
  }
  if (rawClean) params.set('q', rawClean);
  return `/discover?${params.toString()}`;
}

export function formatOpenWebAttribution(openWebResults: OpenWebSearchResponse | null): string {
  if (openWebResults?.sourcesChecked && openWebResults.sourcesChecked.length > 0) {
    const activeLabels = openWebResults.sourcesChecked
      .filter((s) => s.status === 'ok' && s.count > 0)
      .map((s) => s.label);
    if (activeLabels.length > 0) return activeLabels.join(' · ');
  }
  return 'Marginalia · Kagi Small Web · Are.na · 2-hop graph';
}

export function extractCustomTopicValues(query: string): string[] {
  const found = new Set<string>();
  const re = /\b(?:find|topic):(?:"([^"]+)"|'([^']+)'|([^\s()]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(query)) !== null) {
    const val = (match[1] || match[2] || match[3] || '').trim();
    if (val) found.add(val);
  }
  return Array.from(found);
}

export function suggestLensName(query: string): string {
  const cleaned = query
    .replace(/\b(?:in|has|is|cadence):[^\s]+/gi, '')
    .replace(/\b(?:feed|from|person|folder|find|topic|readby|cited):/gi, '')
    .replace(/["()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Saved Lens';
  const words = cleaned.slice(0, 48).split(' ');
  return words
    .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

export function formatLensSchedule(cadence: FeedCadence | string): string {
  if (cadence === 'today') return 'In Today';
  if (cadence === 'digest') return 'Sunday digest';
  return 'Saved view';
}

export function sourceTag(source: DiscoveryCandidate['source'], platform?: string): string {
  if (platform) return platform.toUpperCase();
  switch (source) {
    case 'footnote':
      return 'CITED';
    case 'directory':
      return 'DIRECTORY';
    case 'community':
      return 'COMMUNITY';
    case 'site':
      return 'SITE';
    case 'platform':
      return 'PLATFORM';
    case 'person':
      return 'MEMBER FEED';
    default:
      return 'WEB';
  }
}

export function mergeDiscoveryRows(
  results: SearchResponse | null,
  subscribedUrlSet: Set<string>
): MergedDiscoveryRow[] {
  if (!results) return [];
  const seen = new Set<string>();
  const rows: MergedDiscoveryRow[] = [];

  for (const c of results.discovery || []) {
    const targetUrl = c.feedUrl || c.url;
    if (!targetUrl) continue;
    const norm = targetUrl.replace(/\/+$/, '').toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);

    let metaText: string | null = null;
    if (c.citedCount && c.citedCount > 0) {
      metaText = `CITED ${c.citedCount}×`;
    } else if (c.subscriberCount && c.subscriberCount > 0) {
      metaText = `${c.subscriberCount} READER${c.subscriberCount === 1 ? '' : 'S'}`;
    } else if (c.topics && c.topics.length > 0) {
      metaText = c.topics.slice(0, 2).join(' · ').toUpperCase();
    }

    rows.push({
      key: `disc-${c.id}-${norm}`,
      title: c.title,
      targetUrl,
      description: c.description || c.note || null,
      sourceBadge: sourceTag(c.source, c.platform),
      cadenceLabel: c.cadenceLabel,
      metaText,
      isSubscribed: c.isSubscribed || subscribedUrlSet.has(norm),
      currentCadence: c.currentCadence,
    });
  }

  for (const f of results.feeds || []) {
    const norm = f.url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    rows.push({
      key: `feed-${f.id}`,
      title: f.title,
      targetUrl: f.url,
      description: f.description,
      sourceBadge: 'COMMUNITY',
      cadenceLabel: f.cadenceLabel,
      metaText: `${f.subscriberCount} READER${f.subscriberCount === 1 ? '' : 'S'}`,
      isSubscribed: f.isSubscribed || subscribedUrlSet.has(norm),
      currentCadence: f.cadence,
    });
  }

  return rows.slice(0, 6);
}

/**
 * Decides whether <rich-input>'s internal autocomplete popover should be dismissed
 * so it NEVER lingers over completed queries or collides with live results.
 */
export function shouldAutoDismissPopover(
  el: RichInputElement,
  isInteractiveSheet: boolean,
  explicitArrowTrigger: boolean
): boolean {
  const val = el.value || '';

  // Rule A: Empty field in topbar/modal -> show our curated "Filter by" + Saved Lenses instead
  if (isInteractiveSheet && !val.trim() && !explicitArrowTrigger) {
    return true;
  }

  // If field is empty in inline/lens mode and user didn't hit ArrowDown, keep clean at rest
  if (!val.trim() && !explicitArrowTrigger) {
    return true;
  }

  const caret = typeof el.selectionStart === 'number' ? el.selectionStart : val.length;
  const parsed = typeof el.getParsedQuery === 'function' ? el.getParsedQuery() : null;
  if (!parsed) return false;

  const activeToken = parsed.tokens.find(
    (t) => t.type !== 'whitespace' && t.type !== 'delimiter' && caret >= t.start && caret <= t.end
  );

  // Rule D: Caret is in whitespace / after trailing space of a non-empty query -> suppress 300ms delay popup
  if (!activeToken && val.trim().length > 0 && !explicitArrowTrigger) {
    return true;
  }

  if (activeToken && activeToken.type === 'keyword') {
    const rawVal = activeToken.rawValue || '';
    const innerVal = (activeToken.innerValue || '').trim();

    // Rule B: Completed closed quoted value like -feed:"Kiln Diary" with caret at closing quote
    if (
      activeToken.quoted &&
      rawVal.length >= 2 &&
      (rawVal.endsWith('"') || rawVal.endsWith("'")) &&
      caret === activeToken.end
    ) {
      return true;
    }

    // Rule C: Exact completed unquoted value (e.g. find:design, has:comments, readby:maya)
    // Dismiss when it already matches a configured option exactly and no longer options extend it.
    if (innerVal.length > 0 && caret === activeToken.end && activeToken.keywordLower) {
      const dl = el.querySelector(`datalist#${CSS.escape(activeToken.keywordLower)}`);
      if (dl) {
        const lower = innerVal.toLowerCase().replace(/^@/, '');
        const opts = Array.from(dl.querySelectorAll('option')).map((o) =>
          (o.getAttribute('value') || o.textContent || '').trim().toLowerCase()
        );
        const exact = opts.some((v) => v === lower);
        const hasLongerPrefix = opts.some((v) => v !== lower && v.startsWith(lower));
        if (exact && !hasLongerPrefix) {
          return true;
        }
      }
    }
  }

  return false;
}
