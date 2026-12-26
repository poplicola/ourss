import 'rich-input';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BookmarkPlus,
  BookOpen,
  Check,
  Compass,
  Eye,
  Globe,
  Loader2,
  MessageSquare,
  Plus,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  discover as discoverApi,
  search as searchApi,
  feeds as feedsApi,
  lenses as lensesApi,
  type DiscoveryCandidate,
  type FeedCadence,
  type HumanWebArticle,
  type OpenWebSearchResponse,
  type OpenWebSourceFilter,
  type SavedLens,
  type SearchArticleResult,
  type SearchFacetsResponse,
  type SearchPersonResult,
  type SearchResponse,
} from '../lib/api';
import {
  useAuthStore,
  useExternalArticleStore,
  useFeedPreviewStore,
  useFeedsStore,
  useLensesStore,
  useSearchFacetsStore,
} from '../store/useStore';
import ProvenanceBadges from './ProvenanceBadges';
import PinToLensButton from './PinToLensButton';
import { buildHumanWebMetaHeader } from './HumanWebResultRow';
import { safeHtml } from '../lib/safeHtml';
import { communityAssetUrl } from '../lib/community';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge } from '../utils/age';
import { buildFeedSwatchMap, personAvatarSrc } from '../utils/richOptionIcons';
import type { RichInputElement } from '../types/rich-input';
import toast from 'react-hot-toast';

export interface RichSearchBarProps {
  variant?: 'topbar' | 'inline' | 'lens' | 'modal';
  value?: string;
  onChange?: (value: string) => void;
  onSubmit?: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  onClose?: () => void;
  className?: string;
  inputId?: string;
  dirty?: boolean;
}

const SCOPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'today', label: 'Last 24 hours' },
  { value: 'recent', label: '1–2 days ago' },
  { value: 'fading', label: '2–7 days ago' },
  { value: 'older', label: 'Older than 7 days' },
  { value: 'friends', label: 'Shared by friends' },
  { value: 'liked', label: 'Liked by you' },
  { value: 'unread', label: 'Unread' },
  { value: 'all', label: 'Everything' },
];

const HAS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'comments', label: 'Has discussion' },
  { value: 'passage', label: 'Quoted passage' },
  { value: 'link', label: 'Cited link' },
  { value: 'share', label: 'Shared by a member' },
];

const CADENCE_FACET_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'today', label: 'Daily Today stream' },
  { value: 'lens', label: 'Saved view only' },
  { value: 'digest', label: 'Sunday digest' },
];

const IS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'unread', label: 'Unread' },
  { value: 'read', label: 'Already read' },
  { value: 'liked', label: 'Liked' },
];

const OPEN_DATALISTS: Array<{ id: string; label: string }> = [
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

const QUICK_SYNTAX_HINTS: Array<{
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

function parseOpenWebDirective(rawQuery: string): {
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

function openWebSourceLabel(source: OpenWebSourceFilter | null): string {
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

interface MergedDiscoveryRow {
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

function extractCustomTopicValues(query: string): string[] {
  const found = new Set<string>();
  const re = /\b(?:find|topic):(?:"([^"]+)"|'([^']+)'|([^\s()]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(query)) !== null) {
    const val = (match[1] || match[2] || match[3] || '').trim();
    if (val) found.add(val);
  }
  return Array.from(found);
}

function suggestLensName(query: string): string {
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

function formatLensSchedule(cadence: FeedCadence | string): string {
  if (cadence === 'today') return 'In Today';
  if (cadence === 'digest') return 'Sunday digest';
  return 'Saved view';
}

function sourceTag(source: DiscoveryCandidate['source'], platform?: string): string {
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

function appendDatalist(
  host: HTMLElement,
  id: string,
  label: string,
  options: Array<{ value: string; text?: string; label?: string; imageSrc?: string }>
) {
  const dl = document.createElement('datalist');
  dl.id = id;
  dl.setAttribute('label', label);
  for (const opt of options) {
    const o = document.createElement('option');
    o.setAttribute('value', opt.value);
    if (opt.label && opt.label !== opt.value && opt.label !== (opt.text || opt.value)) {
      o.setAttribute('label', opt.label);
    }
    if (opt.imageSrc) {
      const img = document.createElement('img');
      img.src = opt.imageSrc;
      img.width = 22;
      img.height = 22;
      img.alt = '';
      o.appendChild(img);
    }
    o.appendChild(document.createTextNode(opt.text || opt.value));
    dl.appendChild(o);
  }
  host.appendChild(dl);
}

function syncDatalists(
  el: RichInputElement,
  facets: SearchFacetsResponse | null,
  extraTopics: string[]
) {
  const existing = el.querySelectorAll('datalist');
  existing.forEach((node) => node.remove());

  const feedList = facets?.feeds || [];
  const feedSwatches = buildFeedSwatchMap(
    feedList.map((f) => ({ key: f.id, title: f.title, seed: f.url }))
  );

  const feedOpts = feedList.map((f) => {
    const statusLabel =
      f.unreadCount > 0
        ? `${f.unreadCount} unread`
        : f.isSubscribed && f.cadence && f.cadence !== 'today'
        ? formatLensSchedule(f.cadence)
        : f.isSubscribed
        ? 'connected'
        : `${f.subscriberCount} reader${f.subscriberCount === 1 ? '' : 's'}`;
    return {
      value: f.title,
      text: f.title,
      label: statusLabel,
      imageSrc: feedSwatches.get(f.id),
    };
  });
  appendDatalist(el, 'feed', 'Feed', feedOpts);

  const personOpts = (facets?.people || []).map((p) => ({
    value: p.username,
    text: p.displayName || p.username,
    label: `@${p.username}`,
    imageSrc: personAvatarSrc(p.displayName, p.username, p.avatar),
  }));
  appendDatalist(el, 'from', 'Person', personOpts);
  appendDatalist(el, 'person', 'Person', personOpts);

  appendDatalist(el, 'in', 'Scope', SCOPE_OPTIONS.map(option => ({ ...option, text: option.label })));
  appendDatalist(el, 'has', 'Contains', HAS_OPTIONS);

  const folderOpts = (facets?.folders || []).map((folder) => ({
    value: folder.name,
    text: folder.name,
  }));
  appendDatalist(el, 'folder', 'Folder', folderOpts);

  const readbyOpts = (facets?.people || []).map((p) => ({
    value: p.username,
    text: p.displayName || p.username,
    label: `@${p.username} · ${p.feedCount} feed${p.feedCount === 1 ? '' : 's'}`,
    imageSrc: personAvatarSrc(p.displayName, p.username, p.avatar),
  }));
  appendDatalist(el, 'readby', 'Read by', readbyOpts);

  const citedList = facets?.cited || [];
  const citedSwatches = buildFeedSwatchMap(
    citedList.map((c) => ({ key: c.id, title: c.title, seed: c.url }))
  );
  const citedOpts = citedList.map((c) => ({
    value: c.title,
    text: c.title,
    label: `cited ${c.citedCount}×`,
    imageSrc: citedSwatches.get(c.id),
  }));
  appendDatalist(el, 'cited', 'Cited in footnotes', citedOpts);

  const topicMap = new Map<string, string>();
  for (const tc of facets?.topicCounts || []) {
    topicMap.set(tc.topic.toLowerCase(), `${tc.count} feeds`);
  }
  const topicEntries: Array<{ value: string; text: string; label?: string }> = (
    facets?.topicCounts || []
  ).map((tc) => ({
    value: tc.topic,
    text: tc.topic,
    label: `${tc.count} feeds`,
  }));
  for (const custom of extraTopics) {
    if (!topicMap.has(custom.toLowerCase())) {
      topicMap.set(custom.toLowerCase(), '');
      topicEntries.push({ value: custom, text: custom });
    }
  }
  appendDatalist(el, 'find', 'Find topic', topicEntries);
  appendDatalist(el, 'topic', 'Topic', topicEntries);

  appendDatalist(el, 'cadence', 'Cadence', CADENCE_FACET_OPTIONS);
  appendDatalist(el, 'is', 'Status', IS_OPTIONS);

  for (const open of OPEN_DATALISTS) {
    appendDatalist(el, open.id, open.label, []);
  }
}

/**
 * Applies a higher-priority Custom Highlight (`ourss-negated-value`) to values
 * of negated tokens (e.g. `-feed:"Kiln Diary"`) so exclusions glow warm rust/vermilion.
 */
const activeRichInputs = new Set<RichInputElement>();

function syncAllNegatedValueHighlights() {
  if (typeof window === 'undefined' || typeof CSS === 'undefined' || !('highlights' in CSS)) {
    return;
  }
  const HighlightCtor = (window as unknown as { Highlight?: new () => Highlight }).Highlight;
  if (!HighlightCtor) return;

  let hl = CSS.highlights.get('ourss-negated-value');
  if (!hl) {
    try {
      hl = new HighlightCtor();
      (hl as unknown as { priority?: number }).priority = 5;
      CSS.highlights.set('ourss-negated-value', hl);
    } catch {
      return;
    }
  }
  hl.clear();

  for (const el of activeRichInputs) {
    const input = el.inputElement as unknown as {
      createValueRange?: (s: number, e: number) => AbstractRange;
    } | null;
    if (!input || typeof input.createValueRange !== 'function') continue;
    const text = el.value || '';
    if (!text) continue;
    const parsed = typeof el.getParsedQuery === 'function' ? el.getParsedQuery() : null;
    if (!parsed) continue;
    for (const token of parsed.tokens) {
      if (token.type === 'keyword' && token.operator === '-' && token.rawValue) {
        const valueStart = token.end - token.rawValue.length;
        if (token.end > valueStart && token.end <= text.length) {
          try {
            hl.add(input.createValueRange(valueStart, token.end));
          } catch {
            // ignore transient range errors
          }
        }
      }
    }
  }
}

/**
 * Decides whether <rich-input>'s internal autocomplete popover should be dismissed
 * so it NEVER lingers over completed queries or collides with live results.
 */
function shouldAutoDismissPopover(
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

export default function RichSearchBar({
  variant = 'topbar',
  value: controlledValue,
  onChange,
  onSubmit,
  placeholder,
  autoFocus = false,
  onClose,
  className = '',
  inputId,
  dirty = false,
}: RichSearchBarProps) {
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token);
  const myLenses = useLensesStore((state) => state.mine);
  const communityLenses = useLensesStore((state) => state.community);
  const addLens = useLensesStore((state) => state.addLens);
  const openPreview = useFeedPreviewStore((state) => state.openPreview);
  const openExternalArticle = useExternalArticleStore((state) => state.openArticle);
  const setFeeds = useFeedsStore((state) => state.setFeeds);
  const subscribedFeeds = useFeedsStore((state) => state.feeds);
  const facets = useSearchFacetsStore((state) => state.facets);
  const facetsVersion = useSearchFacetsStore((state) => state.version);
  const setFacets = useSearchFacetsStore((state) => state.setFacets);
  const invalidateFacets = useSearchFacetsStore((state) => state.invalidate);

  const isControlled = controlledValue !== undefined;
  const [internalValue, setInternalValue] = useState(controlledValue ?? '');
  const query = isControlled ? controlledValue : internalValue;

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const richRef = useRef<RichInputElement | null>(null);
  const searchSeqRef = useRef(0);
  const openWebSeqRef = useRef(0);
  const explicitArrowRef = useRef(false);

  const [isFocused, setIsFocused] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(variant === 'modal');
  const [popoverActive, setPopoverActive] = useState(false);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [manualBeyondFeeds, setManualBeyondFeeds] = useState(false);
  const [openWebLoading, setOpenWebLoading] = useState(false);
  const [openWebResults, setOpenWebResults] = useState<OpenWebSearchResponse | null>(null);
  const [openWebError, setOpenWebError] = useState<string | null>(null);
  const [connectingUrls, setConnectingUrls] = useState<Set<string>>(new Set());
  const [connectedUrls, setConnectedUrls] = useState<Set<string>>(new Set());
  const [activeResultIdx, setActiveResultIdx] = useState(-1);

  // Save as Lens inline form state
  const [showSaveLens, setShowSaveLens] = useState(false);
  const [lensName, setLensName] = useState('');
  const [lensDescription, setLensDescription] = useState('');
  const [lensCadence, setLensCadence] = useState<FeedCadence>('lens');
  const [lensShared, setLensShared] = useState(false);
  const [savingLens, setSavingLens] = useState(false);

  const isInteractiveSheet = variant === 'topbar' || variant === 'modal';

  // Fetch / refresh facets
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    searchApi
      .facets(token)
      .then((data) => {
        if (!cancelled) setFacets(data);
      })
      .catch(() => {
        // Facets are progressive enhancement; keep silent if offline
      });
    return () => {
      cancelled = true;
    };
  }, [token, facetsVersion, setFacets]);

  const extraTopics = useMemo(() => extractCustomTopicValues(query), [query]);
  const extraTopicsKey = extraTopics.join('\u0000');

  // Sync light-DOM <datalist> children inside <rich-input>
  useEffect(() => {
    const el = richRef.current;
    if (!el) return;
    syncDatalists(el, facets, extraTopics);
    if (typeof el.updateHighlights === 'function') {
      el.updateHighlights();
    }
  }, [facets, extraTopicsKey]);

  // Sync controlled value into <rich-input> without disturbing caret; dismiss stray popover on external preset changes
  useEffect(() => {
    const el = richRef.current;
    if (!el) return;
    if (el.value !== query) {
      el.value = query;
      if (typeof el.updateHighlights === 'function') {
        el.updateHighlights();
      }
      // External updates (preset click, URL load) should NEVER leave a stale autocomplete dropdown hanging over results
      if (!query.endsWith(':')) {
        el.hideSuggestions?.();
        setPopoverActive(false);
      }
    }
    syncAllNegatedValueHighlights();
  }, [query]);

  // Autofocus if requested (modal)
  useEffect(() => {
    if (!autoFocus) return;
    const timer = setTimeout(() => {
      const el = richRef.current;
      if (!el) return;
      el.focus();
      if (!el.value) {
        el.hideSuggestions?.();
        setPopoverActive(false);
      }
    }, 30);
    return () => clearTimeout(timer);
  }, [autoFocus]);

  // Close topbar sheet when clicking outside
  useEffect(() => {
    if (variant !== 'topbar' || !sheetOpen) return;
    function handleOutside(e: MouseEvent) {
      if (!wrapperRef.current) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest?.('[data-pin-lens-menu="true"]')) return;
      if (!wrapperRef.current.contains(e.target as Node)) {
        setSheetOpen(false);
        setShowSaveLens(false);
        setManualBeyondFeeds(false);
        richRef.current?.hideSuggestions?.();
        setPopoverActive(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [variant, sheetOpen]);

  async function loadMoreArticles() {
    if (!token || !results?.hasMore || searching) return;
    const seq = searchSeqRef.current;
    setSearching(true);
    try {
      const page = await searchApi.query(token, {
        q: query.trim(), offset: results.offset + results.limit, limit: results.limit,
      });
      if (seq !== searchSeqRef.current) return;
      const seen = new Set(results.articles.map(article => article.id));
      setResults({
        ...results, total: page.total, offset: page.offset, hasMore: page.hasMore,
        articles: [...results.articles, ...page.articles.filter(article => !seen.has(article.id))],
      });
    } catch {
      if (seq === searchSeqRef.current) toast.error('Failed to load more articles');
    } finally {
      if (seq === searchSeqRef.current) setSearching(false);
    }
  }

  // Live debounced search for topbar / modal variants
  useEffect(() => {
    if (!isInteractiveSheet || !token) return;
    const trimmed = query.trim();
    if (!trimmed) {
      searchSeqRef.current += 1;
      setResults(null);
      setSearching(false);
      setActiveResultIdx(-1);
      setShowSaveLens(false);
      setManualBeyondFeeds(false);
      return;
    }

    const seq = ++searchSeqRef.current;
    const hasExplicitOpenWebPrefix = Boolean(parseOpenWebDirective(trimmed).explicitSource);
    setSearching(true);
    const timer = setTimeout(() => {
      searchApi
        .query(token, { q: trimmed, limit: 5 })
        .then((res) => {
          if (seq !== searchSeqRef.current) return;
          setResults(res);
          const hasHits =
            (res.articles?.length || 0) +
              (res.discovery?.length || 0) +
              (res.feeds?.length || 0) +
              (res.people?.length || 0) +
              (res.lenses?.length || 0) >
            0;
          // On explicit web:/smallweb:/arena:/scholar:/nearby: queries, keep Enter focused
          // on opening Discover -> Open Web unless the user arrows down to a specific row.
          setActiveResultIdx(!hasExplicitOpenWebPrefix && hasHits ? 0 : -1);
        })
        .catch(() => {
          if (seq !== searchSeqRef.current) return;
          setResults(null);
        })
        .finally(() => {
          if (seq === searchSeqRef.current) {
            setSearching(false);
          }
        });
    }, 180);

    return () => clearTimeout(timer);
  }, [query, isInteractiveSheet, token]);

  const { explicitSource: explicitOpenWebSource, cleanQuery: cleanOpenWebQuery } = useMemo(
    () => parseOpenWebDirective(query),
    [query]
  );
  const beyondFeedsActive = Boolean(explicitOpenWebSource) || manualBeyondFeeds;
  const effectiveOpenWebSource: OpenWebSourceFilter = explicitOpenWebSource || 'all';

  // Opt-in Human Web search (runs only when user toggles "Beyond my feeds" or uses web:/smallweb:/arena:/scholar:/nearby:)
  useEffect(() => {
    if (!isInteractiveSheet || !token || !beyondFeedsActive || cleanOpenWebQuery.length < 2) {
      openWebSeqRef.current += 1;
      setOpenWebResults(null);
      setOpenWebLoading(false);
      setOpenWebError(null);
      return;
    }

    const seq = ++openWebSeqRef.current;
    setOpenWebLoading(true);
    setOpenWebError(null);

    const timer = setTimeout(() => {
      discoverApi
        .openWeb(token, cleanOpenWebQuery, effectiveOpenWebSource, 6)
        .then((res) => {
          if (seq !== openWebSeqRef.current) return;
          setOpenWebResults(res);
        })
        .catch((err) => {
          if (seq !== openWebSeqRef.current) return;
          setOpenWebResults(null);
          setOpenWebError(err instanceof Error ? err.message : 'Open web search unavailable');
        })
        .finally(() => {
          if (seq === openWebSeqRef.current) setOpenWebLoading(false);
        });
    }, 260);

    return () => clearTimeout(timer);
  }, [isInteractiveSheet, token, beyondFeedsActive, cleanOpenWebQuery, effectiveOpenWebSource]);

  const subscribedUrlSet = useMemo(() => {
    const s = new Set<string>();
    for (const sub of subscribedFeeds) {
      if (sub.feed?.url) s.add(sub.feed.url.replace(/\/+$/, '').toLowerCase());
    }
    for (const u of connectedUrls) {
      s.add(u.replace(/\/+$/, '').toLowerCase());
    }
    return s;
  }, [subscribedFeeds, connectedUrls]);

  const mergedDiscovery = useMemo<MergedDiscoveryRow[]>(() => {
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
  }, [results, subscribedUrlSet]);

  const openWebHits: HumanWebArticle[] = useMemo(
    () => (beyondFeedsActive ? (openWebResults?.articles || []).slice(0, 6) : []),
    [beyondFeedsActive, openWebResults]
  );

  const navigableActions = useMemo(() => {
    const libraryActions: Array<{ id: string; run: () => void }> = [];
    for (const a of (results?.articles || [])) {
      libraryActions.push({
        id: `art-${a.id}`,
        run: () => {
          closePanel();
          navigate(`/article/${a.id}`);
        },
      });
    }
    for (const d of mergedDiscovery) {
      libraryActions.push({
        id: d.key,
        run: () => {
          closePanel();
          openPreview(d.targetUrl);
        },
      });
    }
    for (const p of (results?.people || []).slice(0, 4)) {
      libraryActions.push({
        id: `person-${p.id}`,
        run: () => {
          closePanel();
          navigate(`/user/${p.id}`);
        },
      });
    }
    for (const l of (results?.lenses || []).slice(0, 4)) {
      libraryActions.push({
        id: `lens-${l.id}`,
        run: () => {
          closePanel();
          navigate(`/lens/${l.id}`);
        },
      });
    }
    const openWebActions: Array<{ id: string; run: () => void }> = openWebHits.map((item) => ({
      id: `hw-${item.id}`,
      run: () => {
        closePanel();
        openExternalArticle({
          url: item.url,
          title: item.title,
          badges: item.badges,
          feedUrl: item.feedUrl,
          siteName: item.siteName,
          excerpt: item.excerpt,
          author: item.author,
          siteUrl: item.siteUrl,
          publishedAt: item.publishedAt,
          discussionUrl: item.discussionUrl,
        });
      },
    }));
    return explicitOpenWebSource
      ? [...openWebActions, ...libraryActions]
      : [...libraryActions, ...openWebActions];
  }, [results, mergedDiscovery, openWebHits, explicitOpenWebSource, navigate, openPreview, openExternalArticle]);

  function setQueryValue(next: string) {
    if (!isControlled) setInternalValue(next);
    onChange?.(next);
  }

  function closePanel() {
    richRef.current?.hideSuggestions?.();
    setPopoverActive(false);
    if (variant === 'topbar') {
      setSheetOpen(false);
      setShowSaveLens(false);
    } else if (variant === 'modal') {
      onClose?.();
    }
  }

  function buildOpenWebDiscoverUrl(rawClean: string, source: OpenWebSourceFilter | null): string {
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

  function commitSearch(val: string) {
    const trimmed = val.trim();
    richRef.current?.hideSuggestions?.();
    setPopoverActive(false);
    if (onSubmit) {
      onSubmit(trimmed);
      return;
    }
    if (!trimmed) return;
    const { explicitSource, cleanQuery } = parseOpenWebDirective(trimmed);
    closePanel();
    if (variant === 'topbar' && !isControlled) {
      setInternalValue('');
      if (richRef.current) richRef.current.value = '';
    }
    if (explicitSource) {
      navigate(buildOpenWebDiscoverUrl(cleanQuery, explicitSource));
      return;
    }
    navigate(`/discover?q=${encodeURIComponent(trimmed)}`);
  }

  const latestRef = useRef({
    setQueryValue,
    commitSearch,
    navigableActions,
    activeResultIdx,
    variant,
    onClose,
    isInteractiveSheet,
  });
  latestRef.current = {
    setQueryValue,
    commitSearch,
    navigableActions,
    activeResultIdx,
    variant,
    onClose,
    isInteractiveSheet,
  };

  useEffect(() => {
    const el = richRef.current;
    if (!el) return;

    activeRichInputs.add(el);
    syncAllNegatedValueHighlights();

    const popoverEl = el.shadowRoot?.querySelector('.popover') as HTMLElement | null;

    // Intercept internal popover open synchronously BEFORE it paints to enforce zero overlap
    const handleBeforeToggle = (e: Event) => {
      const te = e as ToggleEvent;
      if (te.newState === 'open') {
        const dismiss = shouldAutoDismissPopover(
          el,
          latestRef.current.isInteractiveSheet,
          explicitArrowRef.current
        );
        explicitArrowRef.current = false;
        if (dismiss) {
          e.preventDefault();
          queueMicrotask(() => {
            el.hideSuggestions?.();
            setPopoverActive(false);
          });
          return;
        }
        setPopoverActive(true);
      } else {
        setPopoverActive(false);
      }
    };

    const handleToggle = (e: Event) => {
      const te = e as ToggleEvent;
      if (te.newState === 'open') {
        if (
          shouldAutoDismissPopover(
            el,
            latestRef.current.isInteractiveSheet,
            explicitArrowRef.current
          )
        ) {
          el.hideSuggestions?.();
          setPopoverActive(false);
          return;
        }
        setPopoverActive(true);
      } else {
        setPopoverActive(false);
      }
    };

    const handleInput = () => {
      explicitArrowRef.current = false;
      const next = el.value;
      latestRef.current.setQueryValue(next);
      syncAllNegatedValueHighlights();

      if (shouldAutoDismissPopover(el, latestRef.current.isInteractiveSheet, false)) {
        el.hideSuggestions?.();
        setPopoverActive(false);
      }
      if (latestRef.current.variant === 'topbar') {
        setSheetOpen(true);
      }
    };

    const handleSelect = (e: Event) => {
      explicitArrowRef.current = false;
      const detail = (e as CustomEvent).detail;
      const next = typeof detail?.query === 'string' ? detail.query : el.value;
      latestRef.current.setQueryValue(next);
      syncAllNegatedValueHighlights();
      // When selecting a VALUE (e.g. feed:"Kiln Diary" or find:design), immediately dismiss popover
      // so the user lands cleanly on live results instead of a trailing keyword menu.
      if (detail?.type === 'value') {
        queueMicrotask(() => {
          el.hideSuggestions?.();
          setPopoverActive(false);
        });
      }
    };

    const handleSearch = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const val = typeof detail?.value === 'string' ? detail.value : el.value;
      el.hideSuggestions?.();
      setPopoverActive(false);
      const { navigableActions: actions, activeResultIdx: idx } = latestRef.current;
      if (idx >= 0 && idx < actions.length) {
        actions[idx].run();
      } else {
        latestRef.current.commitSearch(val);
      }
    };

    const handleFocus = () => {
      setIsFocused(true);
      if (shouldAutoDismissPopover(el, latestRef.current.isInteractiveSheet, false)) {
        queueMicrotask(() => {
          el.hideSuggestions?.();
          setPopoverActive(false);
        });
      }
      if (latestRef.current.variant === 'topbar') {
        setSheetOpen(true);
      }
    };

    const handleBlur = () => {
      setIsFocused(false);
      setPopoverActive(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const popoverOpen = Boolean(el.shadowRoot?.querySelector('.popover:popover-open'));

      if (e.key === 'Escape') {
        e.stopPropagation();
        if (popoverOpen) {
          el.hideSuggestions?.();
          setPopoverActive(false);
          return;
        }
        if (latestRef.current.variant === 'topbar') {
          setSheetOpen(false);
          setShowSaveLens(false);
          el.blur();
        } else if (latestRef.current.variant === 'modal') {
          latestRef.current.onClose?.();
        }
        return;
      }

      if (!popoverOpen && e.key === 'ArrowDown') {
        const count = latestRef.current.navigableActions.length;
        if (latestRef.current.isInteractiveSheet && count > 0 && el.value.trim()) {
          e.preventDefault();
          setActiveResultIdx((prev) => (prev + 1) % count);
          return;
        }
        explicitArrowRef.current = true;
      }

      if (!popoverOpen && latestRef.current.isInteractiveSheet && e.key === 'ArrowUp') {
        const count = latestRef.current.navigableActions.length;
        if (count > 0 && el.value.trim()) {
          e.preventDefault();
          setActiveResultIdx((prev) => (prev <= 0 ? count - 1 : prev - 1));
          return;
        }
      }

      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') {
        e.stopPropagation();
      }
    };

    popoverEl?.addEventListener('beforetoggle', handleBeforeToggle);
    popoverEl?.addEventListener('toggle', handleToggle);
    el.addEventListener('input', handleInput);
    el.addEventListener('rich-input-select', handleSelect);
    el.addEventListener('search', handleSearch);
    el.addEventListener('focus', handleFocus);
    el.addEventListener('blur', handleBlur);
    el.addEventListener('keydown', handleKeyDown);

    return () => {
      activeRichInputs.delete(el);
      syncAllNegatedValueHighlights();
      popoverEl?.removeEventListener('beforetoggle', handleBeforeToggle);
      popoverEl?.removeEventListener('toggle', handleToggle);
      el.removeEventListener('input', handleInput);
      el.removeEventListener('rich-input-select', handleSelect);
      el.removeEventListener('search', handleSearch);
      el.removeEventListener('focus', handleFocus);
      el.removeEventListener('blur', handleBlur);
      el.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  function insertStarterToken(tokenStr: string, immediate?: boolean) {
    const el = richRef.current;
    const base = query.trim();
    const next = base ? `${base} ${tokenStr}` : tokenStr;
    setQueryValue(next);
    if (el) {
      el.value = next;
      el.focus();
      el.setSelectionRange(next.length, next.length);
      if (!immediate) {
        explicitArrowRef.current = true;
        (el as unknown as { updateSuggestions?: (t: string) => void }).updateSuggestions?.('arrow');
      } else {
        el.hideSuggestions?.();
        setPopoverActive(false);
      }
    }
  }

  async function handleQuickConnect(url: string) {
    if (!token) return;
    setConnectingUrls((prev) => new Set(prev).add(url));
    try {
      await feedsApi.subscribe(token, { url, cadence: 'today' });
      setConnectedUrls((prev) => new Set(prev).add(url));
      const updated = await feedsApi.getAll(token);
      setFeeds(updated);
      invalidateFacets();
      window.dispatchEvent(new CustomEvent('feeds-refreshed'));
      toast.success('Feed connected');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to connect feed');
    } finally {
      setConnectingUrls((prev) => {
        const next = new Set(prev);
        next.delete(url);
        return next;
      });
    }
  }

  async function handleSaveLens(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !query.trim() || !lensName.trim()) return;
    setSavingLens(true);
    try {
      const created = await lensesApi.create(token, {
        name: lensName.trim(),
        query: query.trim(),
        description: lensDescription.trim() || undefined,
        cadence: lensCadence,
        isShared: lensShared,
      });
      addLens(created);
      invalidateFacets();
      setShowSaveLens(false);
      setLensName('');
      setLensDescription('');
      setLensCadence('lens');
      setLensShared(false);
      if (variant === 'topbar' && !isControlled) {
        setInternalValue('');
        if (richRef.current) richRef.current.value = '';
      }
      toast.success(`Saved lens "${created.name}"`);
      closePanel();
      navigate(`/lens/${created.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save lens');
    } finally {
      setSavingLens(false);
    }
  }

  const defaultPlaceholder =
    variant === 'topbar'
      ? 'Search articles, feeds, or topics…'
      : variant === 'modal'
      ? 'Search articles, feeds, or topics…'
      : variant === 'lens'
      ? 'Filter rule (feed:, from:, has:comments)…'
      : 'Search by topic, paste a site URL, or try find:design…';

  const hasQuery = query.trim().length > 0;
  const articleHits: SearchArticleResult[] = (results?.articles || []);
  const peopleHits: SearchPersonResult[] = (results?.people || []).slice(0, 4);
  const lensHits: SavedLens[] = (results?.lenses || []).slice(0, 4);
  const hasAnyResults =
    articleHits.length > 0 ||
    mergedDiscovery.length > 0 ||
    peopleHits.length > 0 ||
    lensHits.length > 0 ||
    openWebHits.length > 0;

  const openWebAttribution = useMemo(() => {
    if (openWebResults?.sourcesChecked && openWebResults.sourcesChecked.length > 0) {
      const activeLabels = openWebResults.sourcesChecked
        .filter((s) => s.status === 'ok' && s.count > 0)
        .map((s) => s.label);
      if (activeLabels.length > 0) return activeLabels.join(' · ');
    }
    return 'Marginalia · Kagi Small Web · Are.na · 2-hop graph';
  }, [openWebResults]);

  let runningIdx = 0;

  const renderResultsBody = () => {
    if (!hasQuery) {
      const quickLenses = [...myLenses, ...communityLenses].slice(0, 5);
      return (
        <div className="divide-y divide-edge-subtle">
          <div className="px-4 py-3.5">
            <div className="kicker mb-2.5">FILTER BY</div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_SYNTAX_HINTS.map((item) => (
                <button
                  key={item.token}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertStarterToken(item.token, item.immediate)}
                  className="hw-touch inline-flex items-center gap-1.5 min-h-[44px] lg:min-h-0 px-3 py-2 sm:px-2.5 sm:py-1.5 border border-edge-subtle bg-surface-sunken hover:border-ink hover:bg-canvas text-left"
                >
                  <span
                    className={`font-mono text-[12px] font-semibold ${
                      item.family === 'discover' ? 'text-pine' : 'text-accent-600'
                    }`}
                  >
                    {item.token}
                  </span>
                  <span className="text-[12px] text-ink-secondary">
                    {item.hint}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {quickLenses.length > 0 && (
            <div className="py-1.5">
              <div className="px-4 pt-2 pb-1 kicker">SAVED LENSES & READING TABLES</div>
              {quickLenses.map((lens) => (
                <button
                  key={lens.id}
                  type="button"
                  onClick={() => {
                    closePanel();
                    navigate(`/lens/${lens.id}`);
                  }}
                  className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-surface-sunken border-l-2 border-l-transparent hover:border-l-accent"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-ink truncate">
                      <span className="font-mono text-ink-muted mr-1.5">
                        {lens.isShared ? '◇' : '#'}
                      </span>
                      {lens.name}
                    </div>
                    <div className="text-xs text-ink-muted line-clamp-2 sm:line-clamp-1 mt-0.5">
                      {lens.description || lens.query}
                    </div>
                  </div>
                  {variant === 'modal' ? (
                    <ArrowRight className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                  ) : (
                    <span className="kicker shrink-0">{formatLensSchedule(lens.cadence)}</span>
                  )}
                </button>
              ))}
            </div>
          )}

          <div className="px-4 py-3 flex items-center justify-between bg-surface-sunken">
            <button
              type="button"
              onClick={() => {
                closePanel();
                navigate('/discover');
              }}
              className="inline-flex items-center gap-1.5 kicker text-ink hover:text-accent-600"
            >
              <Compass className="w-3.5 h-3.5" />
              Explore Discover →
            </button>
            <span className="kicker hidden sm:inline">
              Combine with <kbd>AND</kbd> <kbd>OR</kbd> <kbd>-</kbd>
            </span>
          </div>
        </div>
      );
    }

    const renderOpenWebSection = () => {
      if (!beyondFeedsActive) return null;
      const totalOpenWebCount =
        openWebResults?.totalAvailable ?? openWebResults?.articles.length ?? 0;
      const hasMoreInDiscover =
        Boolean(openWebResults?.totalAvailable) &&
        (openWebResults?.totalAvailable ?? 0) > openWebHits.length;
      return (
        <section className="border-b border-edge-subtle">
          <div className="px-4 py-2 bg-surface-sunken border-b border-edge-subtle flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="kicker text-pine flex items-center gap-1.5">
                <Globe className="w-3 h-3 shrink-0" />
                <span>
                  BEYOND YOUR FEEDS · HUMAN WEB
                  {totalOpenWebCount > 0 ? ` · ${totalOpenWebCount}` : ''}
                </span>
              </div>
              <div className="kicker text-[10px] truncate mt-0.5">
                {openWebAttribution}
              </div>
            </div>
            {openWebLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-pine shrink-0" />}
          </div>

          {cleanOpenWebQuery.length < 2 ? (
            <div className="px-4 py-4 text-xs text-ink-muted">
              Type at least 2 characters to search Marginalia, Kagi Small Web, Are.na &amp; your 2-hop graph.
            </div>
          ) : openWebLoading && openWebHits.length === 0 ? (
            <div className="px-4 py-5 flex items-center gap-2 kicker">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Scouting the human web…
            </div>
          ) : openWebError ? (
            <div className="px-4 py-4 text-xs text-ink-secondary">
              {openWebError}
            </div>
          ) : openWebHits.length === 0 ? (
            <div className="px-4 py-4 text-xs text-ink-muted">
              No human-web matches for <span className="font-mono text-ink">{cleanOpenWebQuery}</span>.
            </div>
          ) : (
            <div>
              {openWebHits.map((item) => {
                const myIdx = runningIdx++;
                const isAct = myIdx === activeResultIdx;
                const openThisArticle = () => {
                  closePanel();
                  openExternalArticle({
                    url: item.url,
                    title: item.title,
                    badges: item.badges,
                    feedUrl: item.feedUrl,
                    siteName: item.siteName,
                    excerpt: item.excerpt,
                    author: item.author,
                    siteUrl: item.siteUrl,
                    publishedAt: item.publishedAt,
                    discussionUrl: item.discussionUrl,
                  });
                };
                const { primarySite, secondaryDomain } = buildHumanWebMetaHeader(item);
                const hasMetaLine = Boolean(primarySite || secondaryDomain || item.publishedAt);
                return (
                  <div
                    key={item.id}
                    onMouseEnter={() => setActiveResultIdx(myIdx)}
                    className={`px-4 py-3 border-b border-edge-subtle last:border-b-0 border-l-2 space-y-2 ${
                      isAct
                        ? 'switchboard-row-active'
                        : 'border-l-transparent hover:bg-surface-sunken'
                    }`}
                  >
                    <div
                      className="min-w-0 cursor-pointer"
                      onClick={openThisArticle}
                    >
                      {hasMetaLine && (
                        <div className="kicker flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
                          {primarySite && (
                            <span className="normal-case tracking-normal text-ink-secondary truncate">
                              {primarySite}
                            </span>
                          )}
                          {secondaryDomain && (
                            <span className="normal-case tracking-normal text-ink-muted truncate">
                              {primarySite ? '· ' : ''}
                              {secondaryDomain}
                            </span>
                          )}
                          {item.publishedAt && (
                            <span>
                              {primarySite || secondaryDomain ? '· ' : ''}
                              {formatAge(item.publishedAt)}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="text-[14px] font-semibold text-ink leading-snug line-clamp-2">
                        {decodeHtmlEntities(item.title)}
                      </div>
                      {item.excerpt && (
                        <div className="text-xs text-ink-secondary line-clamp-2 mt-0.5 leading-relaxed">
                          {decodeHtmlEntities(item.excerpt)}
                        </div>
                      )}
                    </div>

                    {(item.badges.length > 0 || item.isDomainCard) && (
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <ProvenanceBadges badges={item.badges} max={3} />
                        {item.isDomainCard && (
                          <span className="provenance-chip provenance-chip--craft">
                            Directory site
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <button
                        type="button"
                        data-open-web-read="true"
                        onClick={openThisArticle}
                        className="btn btn-connect hw-touch min-h-0 py-1 px-2.5 text-[11px]"
                      >
                        <BookOpen className="w-3 h-3" />
                        Read
                      </button>
                      <PinToLensButton
                        article={{
                          url: item.url,
                          title: item.title,
                          excerpt: item.excerpt,
                          author: item.author,
                          siteName: item.siteName,
                          siteUrl: item.siteUrl,
                          feedUrl: item.feedUrl,
                          publishedAt: item.publishedAt,
                          badges: item.badges,
                        }}
                        compact
                        align="left"
                      />
                      {item.feedUrl && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            closePanel();
                            openPreview(item.feedUrl!);
                          }}
                          className="btn btn-preview hw-touch min-h-0 py-1 px-2 text-[11px]"
                        >
                          <Eye className="w-3 h-3" />
                          Preview feed
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {cleanOpenWebQuery.length >= 2 && (
            <div className="sticky bottom-0 left-0 right-0 z-10">
              <div
                className="h-8 -mt-8 pointer-events-none"
                style={{
                  background:
                    'linear-gradient(to top, var(--paper) 12%, color-mix(in srgb, var(--paper) 85%, transparent) 55%, transparent 100%)',
                }}
                aria-hidden="true"
              />
              <div className="px-4 py-2 bg-surface-sunken border-t border-edge">
                <button
                  type="button"
                  onClick={() => {
                    closePanel();
                    navigate(buildOpenWebDiscoverUrl(cleanOpenWebQuery, explicitOpenWebSource));
                  }}
                  className="hw-touch inline-flex items-center gap-1.5 kicker text-pine hover:underline underline-offset-2"
                >
                  {hasMoreInDiscover
                    ? `See all ${totalOpenWebCount} Human Web results in Discover →`
                    : totalOpenWebCount > 0
                    ? 'See all Human Web results in Discover →'
                    : 'Open full Human Web view in Discover →'}
                </button>
              </div>
            </div>
          )}
        </section>
      );
    };

    return (
      <div>
        {/* Opt-in Human Web Switchboard header strip (OFF by default unless toggled or prefixed) */}
        <div className="px-4 py-2 border-b border-edge-subtle bg-surface-sunken flex flex-wrap items-center justify-between gap-2">
          <span className="kicker">
            {explicitOpenWebSource
              ? `${openWebSourceLabel(explicitOpenWebSource).toUpperCase()} FIRST · + LIBRARY`
              : beyondFeedsActive
              ? 'YOUR LIBRARY + HUMAN WEB'
              : 'YOUR LIBRARY FIRST'}
          </span>
          <button
            type="button"
            aria-pressed={beyondFeedsActive}
            onClick={() => {
              if (explicitOpenWebSource) {
                setManualBeyondFeeds(false);
                setQueryValue(cleanOpenWebQuery);
                if (richRef.current) richRef.current.value = cleanOpenWebQuery;
              } else {
                setManualBeyondFeeds((v) => !v);
              }
            }}
            className={`hw-touch inline-flex items-center gap-1.5 px-2.5 py-1.5 lg:py-1 font-mono text-[11px] uppercase tracking-[0.06em] border transition-colors whitespace-nowrap ${
              beyondFeedsActive
                ? 'border-pine text-pine bg-canvas'
                : 'border-edge-subtle text-ink-secondary bg-canvas hover:border-ink hover:text-ink'
            }`}
          >
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <span>
              Beyond my feeds
              {beyondFeedsActive ? ' · ON' : ''}
            </span>
          </button>
        </div>

        {/* When user explicitly prefixed web:/smallweb:/arena:/scholar:/nearby:, show Human Web FIRST */}
        {explicitOpenWebSource && renderOpenWebSection()}

        {searching && !results && !beyondFeedsActive && (
          <div className="px-4 py-6 flex items-center gap-2 kicker">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Searching your library…
          </div>
        )}

        {!searching && results && !hasAnyResults && !openWebLoading && (
          <div className="px-4 py-6">
            <div className="kicker mb-1">NO DIRECT MATCHES</div>
            <p className="text-sm text-ink-secondary mb-3">
              Nothing in your library matched <span className="font-mono text-ink">{query}</span>.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {!beyondFeedsActive && cleanOpenWebQuery.length >= 2 && (
                <button
                  type="button"
                  onClick={() => setManualBeyondFeeds(true)}
                  className="btn hw-touch border-pine text-pine min-h-0 py-1.5 text-[11px]"
                >
                  <Globe className="w-3.5 h-3.5" />
                  Search beyond your feeds
                </button>
              )}
              <button
                type="button"
                onClick={() => commitSearch(query)}
                className="btn btn-connect hw-touch min-h-0 py-1.5 text-[11px]"
              >
                Explore Discover for "{query.trim()}" <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* 1. Articles & Passages */}
        {articleHits.length > 0 && (
          <section className="border-b border-edge-subtle">
            <div className="px-4 py-2 bg-surface-sunken border-b border-edge-subtle flex items-center justify-between">
              <span className="kicker text-ink">
                ARTICLES & PASSAGES · {results?.total ?? articleHits.length}
              </span>
              {searching && <Loader2 className="w-3 h-3 animate-spin text-ink-muted" />}
            </div>
            {articleHits.map((article) => {
              const myIdx = runningIdx++;
              const isAct = myIdx === activeResultIdx;
              const firstComment = article.matchingComments?.[0];
              return (
                <button
                  key={article.id}
                  type="button"
                  onClick={() => {
                    closePanel();
                    navigate(`/article/${article.id}`);
                  }}
                  onMouseEnter={() => setActiveResultIdx(myIdx)}
                  className={`w-full text-left px-4 py-3 border-b border-edge-subtle last:border-b-0 border-l-2 ${
                    isAct
                      ? 'switchboard-row-active'
                      : 'border-l-transparent hover:bg-surface-sunken'
                  }`}
                >
                  <div className="kicker flex items-center gap-2">
                    <span className="truncate">{article.feed.title}</span>
                    {article.publishedAt && <span>· {formatAge(article.publishedAt)}</span>}
                    {article._count.comments > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-accent-600 ml-auto shrink-0">
                        <MessageSquare className="w-3 h-3" />
                        {article._count.comments}
                      </span>
                    )}
                  </div>
                  <div className="text-[15px] font-semibold text-ink leading-snug line-clamp-1 mt-0.5">
                    {decodeHtmlEntities(article.title)}
                  </div>
                  {article.matchSnippet ? (
                    <div
                      className="search-snippet text-xs text-ink-secondary line-clamp-2 mt-1 leading-relaxed"
                      dangerouslySetInnerHTML={{ __html: safeHtml(article.matchSnippet) }}
                    />
                  ) : article.excerpt ? (
                    <div className="text-xs text-ink-muted line-clamp-1 mt-1">
                      {decodeHtmlEntities(article.excerpt)}
                    </div>
                  ) : null}
                  {firstComment && (
                    <div className="mt-1.5 pl-2.5 border-l-2 border-accent text-xs text-ink-secondary line-clamp-1">
                      <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-muted mr-1.5">
                        {firstComment.user.displayName || `@${firstComment.user.username}`}
                      </span>
                      {firstComment.quote ? `“${firstComment.quote}” — ` : ''}
                      {firstComment.content}
                    </div>
                  )}
                </button>
              );
            })}
            {results?.hasMore && (
              <button type="button" className="w-full min-h-11 text-sm font-semibold text-pine hover:bg-surface-sunken"
                disabled={searching} onClick={loadMoreArticles}>
                More articles
              </button>
            )}
          </section>
        )}

        {/* 2. Discover & Connect */}
        {mergedDiscovery.length > 0 && (
          <section className="border-b border-edge-subtle">
            <div className="px-4 py-2 bg-surface-sunken border-b border-edge-subtle flex items-center justify-between">
              <span className="kicker text-ink flex items-center gap-1.5">
                <Sparkles className="w-3 h-3 text-pine" />
                DISCOVER & CONNECT · {mergedDiscovery.length}
              </span>
            </div>
            {mergedDiscovery.map((item) => {
              const myIdx = runningIdx++;
              const isAct = myIdx === activeResultIdx;
              const isConnecting = connectingUrls.has(item.targetUrl);
              return (
                <div
                  key={item.key}
                  onMouseEnter={() => setActiveResultIdx(myIdx)}
                  className={`flex items-center gap-3 px-4 py-3 border-b border-edge-subtle last:border-b-0 border-l-2 ${
                    isAct
                      ? 'switchboard-row-active'
                      : 'border-l-transparent hover:bg-surface-sunken'
                  }`}
                >
                  <div
                    className="min-w-0 flex-1 cursor-pointer"
                    onClick={() => {
                      closePanel();
                      openPreview(item.targetUrl);
                    }}
                  >
                    <div className="flex items-center gap-2 kicker">
                      <span className="text-pine">{item.sourceBadge}</span>
                      {item.cadenceLabel && <span>· {item.cadenceLabel}</span>}
                      {item.metaText && <span>· {item.metaText}</span>}
                    </div>
                    <div className="text-[14px] font-semibold text-ink truncate mt-0.5">
                      {decodeHtmlEntities(item.title)}
                    </div>
                    {item.description && (
                      <div className="text-xs text-ink-muted truncate">{item.description}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closePanel();
                        openPreview(item.targetUrl);
                      }}
                      className="btn btn-preview min-h-0 py-1 px-2 text-[11px]"
                      title="Preview recent posts & schedule"
                    >
                      <Eye className="w-3 h-3" />
                      Preview
                    </button>
                    {item.isSubscribed ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.08em] px-2 py-1 border border-pine text-pine">
                        <Check className="w-3 h-3" />
                        {item.currentCadence && item.currentCadence !== 'today'
                          ? item.currentCadence
                          : 'Connected'}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={isConnecting}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleQuickConnect(item.targetUrl);
                        }}
                        className="btn btn-connect min-h-0 py-1 px-2.5 text-[11px]"
                      >
                        {isConnecting ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <>
                            <Plus className="w-3 h-3" />
                            Connect
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {/* 3. People & Lenses */}
        {(peopleHits.length > 0 || lensHits.length > 0) && (
          <section className="border-b border-edge-subtle">
            <div className="px-4 py-2 bg-surface-sunken border-b border-edge-subtle">
              <span className="kicker text-ink">
                PEOPLE & LENSES · {peopleHits.length + lensHits.length}
              </span>
            </div>
            {peopleHits.map((person) => {
              const myIdx = runningIdx++;
              const isAct = myIdx === activeResultIdx;
              return (
                <div
                  key={person.id}
                  onMouseEnter={() => setActiveResultIdx(myIdx)}
                  className={`flex items-center gap-3 px-4 py-2.5 border-b border-edge-subtle last:border-b-0 border-l-2 ${
                    isAct
                      ? 'switchboard-row-active'
                      : 'border-l-transparent hover:bg-surface-sunken'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      closePanel();
                      navigate(`/user/${person.id}`);
                    }}
                    className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                  >
                    {person.avatar ? (
                      <img
                        src={communityAssetUrl(person.avatar)}
                        alt={person.username}
                        className="w-6 h-6 rounded-full object-cover avatar-duotone shrink-0"
                      />
                    ) : (
                      <span className="w-6 h-6 rounded-full bg-ink text-paper font-mono text-[10px] font-semibold flex items-center justify-center shrink-0">
                        {(person.displayName || person.username)[0]?.toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-ink truncate">
                        {person.displayName || person.username}
                      </div>
                      <div className="kicker">
                        @{person.username} · {person.feedCount} feed{person.feedCount === 1 ? '' : 's'}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closePanel();
                      navigate(`/discover?q=${encodeURIComponent(`readby:@${person.username}`)}`);
                    }}
                    className="btn min-h-0 py-1 px-2 text-[11px] shrink-0"
                  >
                    <Users className="w-3 h-3" />
                    See feeds
                  </button>
                </div>
              );
            })}

            {lensHits.map((lens) => {
              const myIdx = runningIdx++;
              const isAct = myIdx === activeResultIdx;
              return (
                <button
                  key={lens.id}
                  type="button"
                  onMouseEnter={() => setActiveResultIdx(myIdx)}
                  onClick={() => {
                    closePanel();
                    navigate(`/lens/${lens.id}`);
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left border-b border-edge-subtle last:border-b-0 border-l-2 ${
                    isAct
                      ? 'switchboard-row-active'
                      : 'border-l-transparent hover:bg-surface-sunken'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-ink truncate">
                      <span className="font-mono text-ink-muted mr-1.5">
                        {lens.isShared ? '◇' : '#'}
                      </span>
                      {lens.name}
                    </div>
                    <div className="text-xs text-ink-muted truncate mt-0.5">
                      {lens.description || lens.query}
                    </div>
                  </div>
                  <span className="kicker shrink-0">
                    {lens.isShared && !lens.isMine && lens.user
                      ? `by @${lens.user.username}`
                      : formatLensSchedule(lens.cadence)}
                  </span>
                </button>
              );
            })}
          </section>
        )}

        {/* 4. Opt-in Human Web ("Beyond your feeds") when manually toggled (non-prefixed queries keep library #1) */}
        {!explicitOpenWebSource && renderOpenWebSection()}

        {/* Inline Save-as-Lens form */}
        {showSaveLens && (
          <form
            onSubmit={handleSaveLens}
            className="px-4 py-3.5 bg-surface-sunken border-b border-edge space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="kicker text-ink">SAVE AS LENS</span>
              <button
                type="button"
                onClick={() => setShowSaveLens(false)}
                className="p-0.5 text-ink-muted hover:text-ink"
                aria-label="Cancel save lens"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={lensName}
                onChange={(e) => setLensName(e.target.value)}
                placeholder="Lens name"
                className="field text-sm py-1.5"
                maxLength={80}
                required
                autoFocus
              />
              <input
                type="text"
                value={lensDescription}
                onChange={(e) => setLensDescription(e.target.value)}
                placeholder="Short description (optional)"
                className="field text-sm py-1.5"
                maxLength={300}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center border border-edge bg-canvas">
                {(['today', 'lens', 'digest'] as FeedCadence[]).map((cad, idx) => (
                  <button
                    key={cad}
                    type="button"
                    onClick={() => setLensCadence(cad)}
                    className={`px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.06em] ${
                      idx > 0 ? 'border-l border-edge' : ''
                    } ${lensCadence === cad ? 'bg-ink text-paper' : 'text-ink-secondary hover:bg-surface-sunken'}`}
                  >
                    {cad === 'today' ? 'Today' : cad === 'digest' ? 'Digest' : 'Saved'}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={lensShared}
                  onChange={(e) => setLensShared(e.target.checked)}
                  className="accent-[var(--ink)]"
                />
                Share as Reading Table
              </label>

              <button
                type="submit"
                disabled={savingLens || !lensName.trim()}
                className="btn btn-ink min-h-0 py-1 px-3 text-[11px]"
              >
                {savingLens ? 'Saving…' : 'Save Lens'}
              </button>
            </div>
          </form>
        )}

        {/* Footer strip */}
        <div className="px-4 py-2.5 bg-canvas flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => {
                if (!showSaveLens && !lensName) {
                  setLensName(suggestLensName(query));
                }
                setShowSaveLens((prev) => !prev);
              }}
              className="inline-flex items-center gap-1.5 kicker text-ink hover:text-accent-600"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              Save as Lens
            </button>
            <button
              type="button"
              onClick={() => commitSearch(query)}
              className="inline-flex items-center gap-1 kicker text-accent-600 hover:underline underline-offset-2"
            >
              Full results →
            </button>
          </div>
          <span className="kicker hidden sm:inline touch-hide-kbd">
            <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>↵</kbd> open · <kbd>esc</kbd> close
          </span>
        </div>
      </div>
    );
  };

  return (
    <div ref={wrapperRef} className={`relative min-w-0 ${className}`}>
      {/* Backdrop scrim for topbar palette so underlying feed text never bleeds into the sheet */}
      {variant === 'topbar' && sheetOpen && (
        <div
          className="fixed inset-0 top-12 bg-black/15 dark:bg-black/45 z-30 backdrop-animate"
          onClick={closePanel}
          aria-hidden="true"
        />
      )}

      <div className="relative z-40 flex items-center shrink-0">
        <rich-input
          ref={richRef}
          id={inputId}
          data-rich-switchboard={variant}
          data-dirty={dirty ? 'true' : undefined}
          operators="-"
          combinators="AND OR"
          delimiters="()"
          placeholder={placeholder || defaultPlaceholder}
          aria-label="Search articles, feeds, people, and discover new sources"
        />
        {variant === 'topbar' && !hasQuery && !isFocused && (
          <div className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1 touch-hide-kbd">
            <kbd className="text-[10px] h-5 min-w-[1.25rem] px-1">/</kbd>
            <kbd className="text-[10px] h-5 min-w-[1.5rem] px-1">⌘K</kbd>
          </div>
        )}
      </div>

      {/* Topbar floating elevated sheet — STRICTLY hidden whenever <rich-input>'s autocomplete popover is open */}
      {variant === 'topbar' && sheetOpen && !popoverActive && (
        <div
          role="region"
          aria-label="Search results"
          className="absolute left-1/2 -translate-x-1/2 top-full mt-1.5 z-40 bg-canvas border border-edge switchboard-sheet max-h-[74vh] overflow-y-auto modal-animate"
          style={{ width: 'min(680px, calc(100vw - 18rem))' }}
        >
          {renderResultsBody()}
        </div>
      )}

      {/* Modal full-height scrollable results sheet — cleanly hidden while autocomplete popover is open */}
      {variant === 'modal' && !popoverActive && (
        <div className="flex-1 min-h-0 border-t border-edge overflow-y-auto">
          {renderResultsBody()}
        </div>
      )}
    </div>
  );
}
