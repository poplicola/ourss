import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  Globe,
  Heart,
  Loader2,
  Lock,
  Pin,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  articles as articlesApi,
  discover as discoverApi,
  lenses as lensesApi,
  type FeedCadence,
  type HumanWebArticle,
  type OpenWebSearchResponse,
  type OpenWebSourceFilter,
  type PinnedLensArticle,
  type SavedLens,
  type SearchArticleResult,
} from '../lib/api';
import {
  useArticlesStore,
  useAuthStore,
  useExternalArticleStore,
  useFeedPreviewStore,
  useFeedsStore,
  useLensesStore,
  useLikedArticlesStore,
  useSearchFacetsStore,
} from '../store/useStore';
import RichSearchBar from '../components/RichSearchBar';
import ProvenanceBadges from '../components/ProvenanceBadges';
import HumanWebResultRow from '../components/HumanWebResultRow';
import { safeHtml } from '../lib/safeHtml';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge, stamp } from '../utils/age';
import { openExternalLink } from '../utils/openExternalLink';
import toast from 'react-hot-toast';

const SCOUT_SOURCES: Array<{ id: OpenWebSourceFilter; label: string }> = [
  { id: 'all', label: 'All sources' },
  { id: 'hn', label: 'Discussions' },
  { id: 'smallweb', label: 'Small Web' },
  { id: 'scholar', label: 'Scholar' },
  { id: 'neighborhood', label: 'Nearby sites' },
  { id: 'marginalia', label: 'Marginalia' },
  { id: 'arena', label: 'Are.na' },
];

function formatScheduleLabel(cadence: FeedCadence | string): string {
  if (cadence === 'today') return 'In Today';
  if (cadence === 'digest') return 'Sunday digest';
  return 'Live view';
}

interface HumanFilterChip {
  label: string;
  tone?: 'default' | 'pine' | 'exclude';
}

/** Translate raw Lens operator syntax into readable plain-English chips so a Lens is immediately legible. */
function describeLensRule(rawQuery: string): HumanFilterChip[] {
  const chips: HumanFilterChip[] = [];
  let rest = rawQuery.trim();

  const scopeLabels: Record<string, string> = {
    today: 'Last 24 hours',
    recent: '1–2 days ago',
    fading: '2–7 days ago',
    older: 'Older than 7 days',
    archive: 'Older than 7 days',
    archived: 'Older than 7 days',
    friends: 'Shared on the Table',
    liked: 'Liked by you',
    unread: 'Unread only',
    all: 'All articles',
  };
  const hasLabels: Record<string, string> = {
    comments: 'Has discussion',
    passage: 'Quoted passage',
    link: 'Cited link',
    share: 'Shared by a member',
  };
  const isLabels: Record<string, string> = {
    unread: 'Unread only',
    read: 'Already read',
    liked: 'Liked by you',
  };

  // Negated filters
  rest = rest.replace(/(?:^|\s)-([a-z]+):(?:"([^"]+)"|'([^']+)'|(\S+))/gi, (_, key: string, q1?: string, q2?: string, q3?: string) => {
    const val = (q1 || q2 || q3 || '').trim();
    const k = key.toLowerCase();
    const label = k === 'has' ? hasLabels[val] : k === 'is' ? isLabels[val] : k === 'in' ? scopeLabels[val.toLowerCase()] : undefined;
    if (val) chips.push({ label: `Exclude ${label || `${k} “${val}”`}`, tone: 'exclude' });
    return ' ';
  });

  // Positive filters
  rest = rest.replace(/\b(in|has|is|feed|author|from|person|folder|cadence|find|topic):(?:"([^"]+)"|'([^']+)'|(\S+))/gi, (_, key: string, q1?: string, q2?: string, q3?: string) => {
    const k = key.toLowerCase();
    const val = (q1 || q2 || q3 || '').trim();
    const lower = val.toLowerCase();
    if (k === 'in') {
      chips.push({ label: scopeLabels[lower] || `In ${val}`, tone: lower === 'friends' ? 'pine' : 'default' });
    } else if (k === 'has') {
      chips.push({ label: hasLabels[lower] || `Has ${val}`, tone: lower === 'comments' ? 'pine' : 'default' });
    } else if (k === 'is') {
      chips.push({ label: isLabels[lower] || val });
    } else if (k === 'author') {
      chips.push({ label: `By ${val}` });
    } else if (k === 'feed') {
      chips.push({ label: `Feed: ${val}` });
    } else if (k === 'folder') {
      chips.push({ label: `Folder: ${val}` });
    } else if (k === 'from' || k === 'person') {
      chips.push({ label: `From @${val.replace(/^@/, '')}`, tone: 'pine' });
    } else if (k === 'find' || k === 'topic') {
      chips.push({ label: `Topic: ${val}`, tone: 'pine' });
    } else if (k === 'cadence') {
      chips.push({ label: `Cadence: ${val}` });
    }
    return ' ';
  });

  const leftover = rest.trim()
    .replace(/^\(([^()]*)\)$/, '$1')
    .replace(/"[^"]*"|\b(?:OR|AND)\b/g, word => word.startsWith('"') ? word : word.toLowerCase())
    .replace(/\s+/g, ' ').trim();
  if (leftover) {
    chips.unshift({ label: `Matches “${leftover}”`, tone: 'pine' });
  }

  return chips.length > 0 ? chips : [{ label: rawQuery.trim() }];
}

function normalizeUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

/** Extract plain topic words from a Lens query rule by stripping operator syntax. */
function extractScoutTerms(ruleQuery: string, fallbackName: string): string {
  const withoutOperators = ruleQuery
    // Drop negated filters completely
    .replace(/(?:^|\s)-[a-z]+:(?:"[^"]*"|'[^']*'|\S+)/gi, ' ')
    // Drop structural / library facet operators and their arguments
    .replace(/\b(?:in|has|is|cadence|feed|from|person|folder|readby|cited|site|url|author):(?:"[^"]*"|'[^']*'|\S+)/gi, ' ')
    // Keep values of topic/discovery prefixes by removing just the prefix
    .replace(/\b(?:find|topic|web|smallweb|arena|scholar|nearby|arxiv|news|podcast):/gi, '');

  // If the rule contains an OR disjunction like `(repair OR tool OR seed)`, extract the first
  // OR branch as the default Scout seed instead of mashing all branches into an accidental AND query.
  const primaryBranch = /\bOR\b/i.test(withoutOperators)
    ? withoutOperators
        .split(/\bOR\b/i)
        .map((part) =>
          part
            .replace(/\bAND\b/gi, ' ')
            .replace(/["'()]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        )
        .find((part) => part.length >= 2) || ''
    : withoutOperators
        .replace(/\bAND\b/gi, ' ')
        .replace(/["'()]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

  return primaryBranch.length >= 2 ? primaryBranch : fallbackName.trim();
}

export default function LensView() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token)!;
  const me = useAuthStore((state) => state.user);
  const addLens = useLensesStore((state) => state.addLens);
  const updateLensStore = useLensesStore((state) => state.updateLens);
  const removeLensStore = useLensesStore((state) => state.removeLens);
  const registerPins = useLensesStore((state) => state.registerPins);
  const registerPin = useLensesStore((state) => state.registerPin);
  const unregisterPin = useLensesStore((state) => state.unregisterPin);
  const invalidateFacets = useSearchFacetsStore((state) => state.invalidate);
  const setSharedArticles = useArticlesStore((state) => state.setSharedArticles);
  const openExternalArticle = useExternalArticleStore((state) => state.openArticle);
  const openPreview = useFeedPreviewStore((state) => state.openPreview);
  const subscribedFeeds = useFeedsStore((state) => state.feeds);
  const { addLikedArticle, removeLikedArticle, isArticleLiked } = useLikedArticlesStore();

  const [lens, setLens] = useState<SavedLens | null>(null);
  const [articles, setArticles] = useState<SearchArticleResult[]>([]);
  const [pinnedArticles, setPinnedArticles] = useState<PinnedLensArticle[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Pin & Scout state
  const [unpinningId, setUnpinningId] = useState<string | null>(null);
  const [scoutOpen, setScoutOpen] = useState(false);
  const [scoutQuery, setScoutQuery] = useState('');
  const [scoutActiveQuery, setScoutActiveQuery] = useState('');
  const [scoutSource, setScoutSource] = useState<OpenWebSourceFilter>('all');
  const [scoutLoading, setScoutLoading] = useState(false);
  const [scoutError, setScoutError] = useState<string | null>(null);
  const [scoutData, setScoutData] = useState<OpenWebSearchResponse | null>(null);
  const [scoutUnavailableSources, setScoutUnavailableSources] = useState<Record<string, string>>({});
  const [pinningScoutUrl, setPinningScoutUrl] = useState<string | null>(null);
  const scoutSeqRef = useRef(0);

  // Editable query / metadata state
  const [draftQuery, setDraftQuery] = useState('');
  const [draftName, setDraftName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftCadence, setDraftCadence] = useState<FeedCadence>('lens');
  const [editingRule, setEditingRule] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setEditingMeta(false);
    setEditingRule(false);
    setConfirmDelete(false);
    setScoutOpen(false);
    setScoutData(null);
    setScoutError(null);

    lensesApi
      .getArticles(token, id, { limit: 60, offset: 0 })
      .then((res) => {
        if (cancelled) return;
        const pins = res.pinnedArticles ?? [];
        setLens(res.lens);
        setArticles(res.articles);
        setPinnedArticles(pins);
        if (me && res.lens.userId === me.id) {
          registerPins(res.lens.id, res.lens.name, pins);
        }
        setTotal(res.total);
        setDraftQuery(res.lens.query);
        setDraftName(res.lens.name);
        setDraftDescription(res.lens.description || '');
        setDraftCadence(res.lens.cadence);
        const extracted = extractScoutTerms(res.lens.query, res.lens.name);
        setScoutQuery(extracted);
        setScoutActiveQuery(extracted);
        res.articles.forEach((a) => {
          if (a.isLiked) addLikedArticle(a.id);
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load lens');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id, token, refreshTick, addLikedArticle]);

  const isOwner = Boolean(lens && me && lens.userId === me.id);
  const queryChanged = Boolean(lens && draftQuery.trim() !== lens.query.trim());

  const subscribedFeedUrlSet = useMemo(() => {
    const s = new Set<string>();
    for (const sub of subscribedFeeds) {
      if (sub.feed?.url) s.add(normalizeUrl(sub.feed.url));
    }
    return s;
  }, [subscribedFeeds]);

  const pinnedUrlSet = useMemo(() => {
    const s = new Set<string>();
    for (const p of pinnedArticles) {
      s.add(normalizeUrl(p.url));
    }
    return s;
  }, [pinnedArticles]);

  // Run Human Web scout when panel is open and active query/source changes
  useEffect(() => {
    if (!scoutOpen || !token || scoutActiveQuery.trim().length < 2) return;
    const seq = ++scoutSeqRef.current;
    setScoutLoading(true);
    setScoutError(null);

    discoverApi
      .openWeb(token, scoutActiveQuery.trim(), scoutSource, 8)
      .then((res) => {
        if (seq !== scoutSeqRef.current) return;
        setScoutData(res);
        if (res.sourcesChecked?.length) {
          setScoutUnavailableSources((prev) => {
            const next = { ...prev };
            for (const s of res.sourcesChecked) {
              if (s.status === 'unavailable') {
                next[s.source] = s.reason || `${s.label} is currently unavailable`;
              } else {
                delete next[s.source];
              }
            }
            return next;
          });
        }
      })
      .catch((err) => {
        if (seq !== scoutSeqRef.current) return;
        setScoutData(null);
        setScoutError(err instanceof Error ? err.message : 'Web search failed');
      })
      .finally(() => {
        if (seq === scoutSeqRef.current) setScoutLoading(false);
      });
  }, [scoutOpen, scoutActiveQuery, scoutSource, token]);

  async function handleUnpin(pin: PinnedLensArticle) {
    if (!lens || !isOwner || unpinningId) return;
    setUnpinningId(pin.id);
    try {
      await lensesApi.unpinArticle(token, lens.id, pin.id);
      const nextCount = Math.max(0, pinnedArticles.length - 1);
      setPinnedArticles((prev) => prev.filter((p) => p.id !== pin.id));
      updateLensStore(lens.id, { _count: { pins: nextCount } });
      unregisterPin(lens.id, pin.url);
      toast.success('Link removed');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove link');
    } finally {
      setUnpinningId(null);
    }
  }

  async function handlePinScoutArticle(art: HumanWebArticle) {
    if (!lens || !isOwner || pinningScoutUrl) return;
    setPinningScoutUrl(art.url);
    try {
      const created = await lensesApi.pinArticle(token, lens.id, {
        url: art.url,
        title: art.title,
        excerpt: art.excerpt,
        author: art.author,
        siteName: art.siteName,
        siteUrl: art.siteUrl,
        feedUrl: art.feedUrl,
        publishedAt: art.publishedAt,
        badges: art.badges,
      });
      setPinnedArticles((prev) => {
        const filtered = prev.filter((p) => p.id !== created.id && normalizeUrl(p.url) !== normalizeUrl(created.url));
        const next = [created, ...filtered];
        updateLensStore(lens.id, { _count: { pins: next.length } });
        return next;
      });
      registerPin(lens.id, lens.name, created.url || art.url, created.id);
      toast.success(`Clipped to "${lens.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not clip link');
    } finally {
      setPinningScoutUrl(null);
    }
  }

  const orderedScoutSources = useMemo(() => {
    const live = SCOUT_SOURCES.filter((s) => !scoutUnavailableSources[s.id]);
    const unavail = SCOUT_SOURCES.filter((s) => Boolean(scoutUnavailableSources[s.id]));
    return [...live, ...unavail];
  }, [scoutUnavailableSources]);

  const scoutStatusSummary = useMemo(() => {
    if (!scoutData) return null;
    const visible = scoutData.sourcesChecked.filter(
      (s) =>
        (s.status === 'ok' && s.count > 0) ||
        (scoutSource !== 'all' && s.source === scoutSource && s.status !== 'unavailable')
    );
    const unavailable = scoutData.sourcesChecked.filter((s) => s.status === 'unavailable');
    return { visible, unavailable };
  }, [scoutData, scoutSource]);

  function handleScoutSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = scoutQuery.trim();
    if (trimmed.length < 2) return;
    setScoutActiveQuery(trimmed);
  }

  async function handleUpdateQuery(explicitQuery?: string) {
    if (!lens || !isOwner) return;
    const nextQ = (explicitQuery ?? draftQuery).trim();
    if (!nextQ) return;
    setSaving(true);
    try {
      const updated = await lensesApi.update(token, lens.id, { query: nextQ });
      setLens(updated);
      updateLensStore(lens.id, updated);
      invalidateFacets();
      setEditingRule(false);
      setRefreshTick((n) => n + 1);
      toast.success('Filter updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update filter');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveMeta(e: React.FormEvent) {
    e.preventDefault();
    if (!lens || !isOwner || !draftName.trim()) return;
    setSaving(true);
    try {
      const updated = await lensesApi.update(token, lens.id, {
        name: draftName.trim(),
        description: draftDescription.trim() || null,
        cadence: draftCadence,
      });
      setLens(updated);
      updateLensStore(lens.id, updated);
      invalidateFacets();
      setEditingMeta(false);
      setConfirmDelete(false);
      setRefreshTick((n) => n + 1);
      toast.success('Lens saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save lens');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleShare() {
    if (!lens || !isOwner) return;
    setSaving(true);
    try {
      const updated = await lensesApi.update(token, lens.id, { isShared: !lens.isShared });
      setLens(updated);
      updateLensStore(lens.id, updated);
      invalidateFacets();
      toast.success(updated.isShared ? 'Shared with your community under Shared lenses' : 'Set to private lens');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update sharing');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!lens || !isOwner) return;
    setSaving(true);
    try {
      await lensesApi.remove(token, lens.id);
      removeLensStore(lens.id);
      invalidateFacets();
      toast.success('Lens deleted');
      navigate('/read');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete lens');
    } finally {
      setSaving(false);
    }
  }

  async function handleCopyLens() {
    if (!lens) return;
    setCloning(true);
    try {
      const created = await lensesApi.create(token, {
        name: lens.name,
        query: draftQuery.trim() || lens.query,
        description: lens.description || undefined,
        cadence: lens.cadence,
        isShared: false,
      });
      addLens(created);
      invalidateFacets();
      toast.success(`Copied "${created.name}" to your Lenses`);
      navigate(`/lens/${created.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to copy lens');
    } finally {
      setCloning(false);
    }
  }

  async function handleToggleLike(articleId: string, currentlyLiked: boolean) {
    try {
      if (currentlyLiked) {
        await articlesApi.unlike(token, articleId);
        removeLikedArticle(articleId);
      } else {
        await articlesApi.like(token, articleId);
        addLikedArticle(articleId);
      }
      setArticles((prev) =>
        prev.map((a) => (a.id === articleId ? { ...a, isLiked: !currentlyLiked } : a))
      );
    } catch {
      toast.error('Failed to update article');
    }
  }

  function openArticle(article: SearchArticleResult) {
    setSharedArticles(articles as any[]);
    navigate(`/article/${article.id}`);
  }

  if (loading && !lens) {
    return (
      <div className="pl-4 lg:pl-6 py-10 flex items-center gap-2 kicker">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Running lens…
      </div>
    );
  }

  if (error || !lens) {
    return (
      <div className="pl-4 lg:pl-6 pr-4 py-10 max-w-list">
        <div className="kicker text-signal mb-1">LENS UNAVAILABLE</div>
        <p className="text-sm text-ink-secondary mb-4">{error || 'This lens could not be found.'}</p>
        <button type="button" onClick={() => navigate('/read')} className="btn">
          Back to Read
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-full [overflow-wrap:anywhere] bg-canvas page-transition">
      <div className="sticky top-0 z-10 flex items-center gap-4 px-4 lg:px-6 border-b border-edge-subtle bg-canvas text-sm text-ink-secondary">
        <button type="button" onClick={() => navigate(-1)} className="flex items-center gap-1.5 min-h-11 hover:text-accent">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <button
          type="button"
          onClick={() => setRefreshTick((n) => n + 1)}
          className="flex items-center gap-1.5 min-h-11 hover:text-accent"
          aria-label="Refresh lens results"
          title="Refresh lens results"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'refresh-spinning' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
        <span className="flex-1" />
        {isOwner ? (
          <button
            type="button"
            onClick={() => {
              setEditingMeta((v) => !v);
              setConfirmDelete(false);
            }}
            aria-expanded={editingMeta}
            title="Edit details and sharing"
            className={`inline-flex items-center gap-2 min-h-11 hover:text-accent ${editingMeta ? 'text-accent' : ''}`}
          >
            {editingMeta ? 'Close edit' : 'Edit details'}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleCopyLens}
            disabled={cloning}
            className="inline-flex items-center gap-2 min-h-11 hover:text-accent"
          >
            {cloning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" /> Copy lens
              </>
            )}
          </button>
        )}
      </div>

      <div className="px-4 lg:px-6 py-5 lg:py-6 [overflow-wrap:anywhere]">
        <div className="kicker flex flex-wrap items-center gap-x-2 gap-y-1 mb-1.5">
          <span className="inline-flex items-center gap-1.5 text-pine">
            {lens.isShared ? <Globe className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {lens.isShared ? 'Shared lens' : 'Private lens'}
          </span>
          <span>· {formatScheduleLabel(lens.cadence)}</span>
          {pinnedArticles.length > 0 && (
            <a href="#clipped-links" className="text-ink-secondary underline underline-offset-4 hover:text-accent">
              {pinnedArticles.length} clipped {pinnedArticles.length === 1 ? 'link' : 'links'}
            </a>
          )}
          {!isOwner && lens.user && (
            <span>· by {lens.user.displayName || `@${lens.user.username}`}</span>
          )}
        </div>

        <h1 className="text-2xl lg:text-[26px]">{lens.name}</h1>
        {lens.description && (
          <p className="mt-1 text-sm text-ink-secondary max-w-prose">{lens.description}</p>
        )}

        {/* Inline Edit panel (includes Delete Lens at bottom safely separated from Save) */}
        {editingMeta && isOwner && (
          <form
            onSubmit={handleSaveMeta}
            className="mt-4 max-w-3xl p-4 border border-edge bg-surface-sunken space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label">NAME</label>
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="field text-sm py-1.5"
                  maxLength={80}
                  required
                />
              </div>
              <div>
                <label className="label">DESCRIPTION</label>
                <input
                  type="text"
                  value={draftDescription}
                  onChange={(e) => setDraftDescription(e.target.value)}
                  className="field text-sm py-1.5"
                  maxLength={300}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="label mb-1">SCHEDULE</div>
                <div className="flex items-center border border-edge bg-canvas">
                  {(['today', 'lens', 'digest'] as FeedCadence[]).map((cad, idx) => (
                    <button
                      key={cad}
                      type="button"
                      onClick={() => setDraftCadence(cad)}
                      className={`px-2 py-2 text-xs ${
                        idx > 0 ? 'border-l border-edge' : ''
                      } ${draftCadence === cad ? 'bg-ink text-canvas' : 'text-ink-secondary hover:bg-surface-sunken'}`}
                    >
                      {cad === 'today' ? 'In Today' : cad === 'digest' ? 'Sunday digest' : 'Live view'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2 self-end">
                <button
                  type="button"
                  onClick={() => {
                    setEditingMeta(false);
                    setConfirmDelete(false);
                  }}
                  className="btn btn-quiet min-h-0 py-1.5"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !draftName.trim()}
                  className="btn btn-ink min-h-0 py-1.5"
                >
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={handleToggleShare}
              disabled={saving}
              className="inline-flex items-center gap-2 text-sm text-accent min-h-11 hover:underline"
            >
              {lens.isShared ? <Lock className="w-4 h-4" /> : <Globe className="w-4 h-4" />}
              {lens.isShared ? 'Make this lens private' : 'Share this lens with your community'}
            </button>

            {/* Danger zone inside Edit panel */}
            <div className="pt-3 border-t border-edge-subtle flex flex-wrap items-center justify-between gap-2">
              {confirmDelete ? (
                <>
                  <span className="text-xs text-ink">
                    Delete “{lens.name}”? Your feeds and articles stay intact.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="btn btn-quiet min-h-0 py-1 px-2 text-[11px]"
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={saving}
                      className="btn btn-danger min-h-0 py-1 px-2.5 text-[11px]"
                    >
                      {saving ? 'Deleting…' : 'Confirm delete'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className="text-xs text-ink-muted">
                    Remove this lens from your sidebar.
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="btn btn-danger min-h-0 py-1 px-2.5 text-[11px]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete lens
                  </button>
                </>
              )}
            </div>
          </form>
        )}

        {/* Plain-English filter summary chips; expands inline rule editor only when Edit filter is clicked */}
        <div id="lens-filter" className="mt-2.5 max-w-3xl">
          {!editingRule ? (
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="kicker text-ink-muted shrink-0 mr-1">SHOWING:</span>
              {describeLensRule(lens.query).map((chip, idx) => (
                <span
                  key={`${chip.label}-${idx}`}
                  className={`max-w-full px-2.5 py-1 text-[13px] border ${
                    chip.tone === 'pine'
                      ? 'border-edge-subtle bg-surface-sunken text-pine'
                      : chip.tone === 'exclude'
                        ? 'border-edge-subtle border-dashed text-ink-secondary'
                        : 'border-edge-subtle bg-surface-sunken text-ink-secondary'
                  }`}
                >
                  {chip.label}
                </span>
              ))}
              {isOwner && (
                <button
                  type="button"
                  onClick={() => setEditingRule(true)}
                  className="hw-touch px-1.5 text-[13px] text-accent hover:underline underline-offset-2"
                >
                  Edit filter
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="kicker text-ink">Edit filter</span>
                  <span className="kicker normal-case tracking-normal">· Enter to save</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDraftQuery(lens.query);
                    setEditingRule(false);
                  }}
                  className="hw-touch inline-flex items-center kicker hover:text-ink px-1"
                >
                  Cancel
                </button>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <RichSearchBar
                  variant="lens"
                  value={draftQuery}
                  dirty={queryChanged}
                  onChange={setDraftQuery}
                  onSubmit={(val) => handleUpdateQuery(val)}
                  className="flex-1"
                />
                <button
                  type="button"
                  disabled={saving || !draftQuery.trim() || !queryChanged}
                  onClick={() => handleUpdateQuery()}
                  className="btn btn-ink hw-touch shrink-0"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Save filter
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Matched articles stream */}
      <div>
        <h2 className="px-4 lg:px-6 py-2.5 border-y border-edge bg-surface-sunken text-sm font-semibold tracking-normal">
          Matching articles from your feeds <span className="font-mono font-normal text-ink-muted">· {total}</span>
        </h2>
        {loading && articles.length === 0 ? (
          <div className="pl-4 lg:pl-6 py-10 kicker">Loading matches…</div>
        ) : articles.length === 0 ? (
          <div className="pl-4 lg:pl-6 pr-4 py-10 max-w-list">
            <h3 className="font-semibold text-base tracking-normal">No matches yet</h3>
            <p className="mt-1 text-sm leading-relaxed text-ink-secondary">
              This lens checks your feeds for articles that match the filters above.
              New matches appear here automatically.
            </p>
            <p className="mt-2 text-sm text-ink-secondary">
              {isOwner ? 'Try a broader topic or remove a filter.' : 'Make a private copy to change the filters.'}
            </p>
            <button
              type="button"
              disabled={cloning}
              onClick={() => {
                if (!isOwner) return handleCopyLens();
                setEditingRule(true);
                document.getElementById('lens-filter')?.scrollIntoView({ block: 'center' });
              }}
              className="min-h-11 text-sm text-accent hover:underline"
            >
              {isOwner ? 'Edit filter' : 'Copy lens'}
            </button>
          </div>
        ) : (
          articles.map((article, idx) => {
            const liked = isArticleLiked(article.id) || article.isLiked;
            return (
              <article
                key={article.id}
                onClick={() => openArticle(article)}
                className="grid grid-cols-1 sm:grid-cols-[4.5rem_1fr] border-b border-edge-subtle cursor-pointer hover:bg-surface-sunken"
              >
                <div className="hidden sm:flex items-start pl-2 lg:pl-3 pr-2 py-3 border-r border-edge-subtle gap-1.5">
                  <span className="stamp">{stamp(idx)}</span>
                  {!article.isRead && <span className="dot mt-1.5" aria-label="unread" />}
                </div>
                <div className="min-w-0 px-4 py-4 max-w-list">
                  <div className="kicker flex items-center gap-2">
                    {!article.isRead && <span className="dot sm:hidden" aria-label="unread" />}
                    <span className="truncate">{article.feed.title}</span>
                    {article.publishedAt && <span>· {formatAge(article.publishedAt)}</span>}
                    {article.author && <span className="hidden sm:inline truncate">· {article.author}</span>}
                  </div>
                  <h2 className="font-sans text-[18px] font-semibold leading-snug tracking-normal text-ink line-clamp-2 mt-0.5">
                    {decodeHtmlEntities(article.title)}
                  </h2>

                  {article.matchSnippet ? (
                    <p
                      className="search-snippet mt-1 text-sm text-ink-secondary leading-relaxed line-clamp-3"
                      dangerouslySetInnerHTML={{ __html: safeHtml(article.matchSnippet) }}
                    />
                  ) : article.excerpt ? (
                    <p className="mt-1 text-sm text-ink-secondary leading-relaxed line-clamp-2">
                      {decodeHtmlEntities(article.excerpt)}
                    </p>
                  ) : null}

                  {article.matchingComments && article.matchingComments.length > 0 && (
                    <div className="mt-2.5 space-y-2.5">
                      {article.matchingComments.slice(0, 2).map((c) => (
                        <div key={c.id}>
                          <div className="kicker mb-1">
                            {c.user.displayName || `@${c.user.username}`} · {formatAge(c.createdAt)}
                          </div>
                          {c.quote && (
                            <span className="comment-quote line-clamp-2 mb-1.5">
                              {c.quote}
                            </span>
                          )}
                          <blockquote className="pl-3 border-l-2 border-ink text-[15px] text-ink-secondary leading-relaxed line-clamp-2">
                            {c.content}
                          </blockquote>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 mt-2 kicker">
                    <a
                      href={article.url}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openExternalLink(article.url);
                      }}
                      className="inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1.5 text-ink-secondary hover:text-ink transition-colors"
                    >
                      <ExternalLink className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
                      <span>Source</span>
                    </a>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleLike(article.id, liked);
                      }}
                      aria-pressed={liked}
                      className={`inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1.5 uppercase tracking-[0.08em] hover:text-ink transition-colors ${
                        liked ? 'text-accent-600' : 'text-ink-secondary'
                      }`}
                      title={liked ? 'Unlike' : 'Like'}
                    >
                      <Heart className="w-3 h-3 stroke-[1.75]" fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
                      <span>{liked ? 'Liked' : 'Like'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/article/${article.id}?share=1`);
                      }}
                      className="inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1.5 uppercase tracking-[0.08em] text-ink-secondary hover:text-ink transition-colors"
                      aria-label="Share article"
                    >
                      <Share2 className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
                      <span>Share</span>
                    </button>
                    {article._count.comments > 0 && (
                      <span className="text-ink-muted">
                        {article._count.comments} {article._count.comments === 1 ? 'comment' : 'comments'}
                      </span>
                    )}
                    {article._count.likes > 0 && (
                      <span className="text-ink-muted">
                        {article._count.likes} {article._count.likes === 1 ? 'like' : 'likes'}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      {pinnedArticles.length > 0 && (
        <section id="clipped-links" className="scroll-mt-12 border-t border-edge">
          <div className="px-4 lg:px-6 py-2.5 bg-surface-sunken border-b border-edge-subtle flex flex-wrap items-center gap-x-4 gap-y-1">
            <h2 className="text-sm font-semibold tracking-normal flex items-center gap-2">
              <Pin className="w-3.5 h-3.5 text-pine" />
              Clipped links <span className="font-mono font-normal text-ink-muted">· {pinnedArticles.length}</span>
            </h2>
            <span className="text-xs text-ink-muted">Outside links saved by hand to this lens</span>
          </div>

          {pinnedArticles.map((pin, idx) => {
            const feedSubscribed =
              Boolean(pin.feedUrl) && subscribedFeedUrlSet.has(normalizeUrl(pin.feedUrl));
            const pinnedWhen = formatAge(pin.pinnedAt || pin.createdAt);
            const publishedWhen = pin.publishedAt ? formatAge(pin.publishedAt) : '';
            const pinSiteLabel = decodeHtmlEntities((pin.siteName || pin.domain || '').trim());
            const pinAuthorDecoded = pin.author ? decodeHtmlEntities(pin.author).trim() : null;
            const showPinAuthor =
              Boolean(pinAuthorDecoded) &&
              pinAuthorDecoded!.toLowerCase() !== pinSiteLabel.toLowerCase() &&
              pinAuthorDecoded!.toLowerCase() !== (pin.domain || '').trim().toLowerCase();
            const openThisPin = () =>
              openExternalArticle({
                url: pin.url,
                title: pin.title,
                badges: pin.badges,
                feedUrl: pin.feedUrl,
                siteName: pin.siteName || pin.domain,
                excerpt: pin.excerpt,
                author: pin.author,
                siteUrl: pin.siteUrl,
                publishedAt: pin.publishedAt,
              });

            return (
              <article
                key={pin.id}
                className="grid grid-cols-1 sm:grid-cols-[4.5rem_1fr] lg:grid-cols-[4.75rem_1fr] border-b border-edge-subtle last:border-b-0 hover:bg-surface-sunken transition-colors"
              >
                <div className="hidden sm:flex items-start pl-2.5 lg:pl-3 pr-2 py-2.5 border-r border-edge-subtle">
                  <span className="stamp text-pine">
                    № {String(idx + 1).padStart(2, '0')}
                  </span>
                </div>

                <div className="min-w-0 px-4 sm:pl-3 lg:pl-4 sm:pr-4 py-2.5 space-y-1">
                  <div className="max-w-list space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="stamp text-pine sm:hidden mr-0.5">
                        № {String(idx + 1).padStart(2, '0')}
                      </span>
                      <ProvenanceBadges badges={pin.badges} max={4} />
                    </div>

                    <div className="kicker flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span className="normal-case tracking-normal text-ink-secondary truncate">
                        {pinSiteLabel}
                      </span>
                      {showPinAuthor && <span>{pinAuthorDecoded}</span>}
                      {publishedWhen && <span>{publishedWhen}</span>}
                      <span>Clipped {pinnedWhen}</span>
                    </div>

                    <h2 className="font-sans text-[17px] font-semibold leading-snug tracking-normal text-ink">
                      <button
                        type="button"
                        onClick={openThisPin}
                        className="text-left hover:text-accent-600 break-words"
                      >
                        {decodeHtmlEntities(pin.title)}
                      </button>
                    </h2>

                    {pin.excerpt && (
                      <p className="text-[13.5px] text-ink-secondary leading-snug line-clamp-2">
                        {decodeHtmlEntities(pin.excerpt)}
                      </p>
                    )}

                    {pin.note && (
                      <blockquote className="pl-2.5 border-l-2 border-pine text-[13.5px] text-ink-secondary leading-snug">
                        {pin.note}
                      </blockquote>
                    )}
                  </div>

                  {/* Action row spans full container width so Unpin sits dead-flush with the right edge */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      data-open-web-read="true"
                      onClick={openThisPin}
                      className="btn btn-connect hw-touch min-h-0 py-1 px-2.5 text-[11px]"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      Read
                    </button>
                    {pin.feedUrl && (
                      <button
                        type="button"
                        onClick={() => openPreview(pin.feedUrl!)}
                        className={`hw-touch inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em] px-2.5 py-1 border transition-colors ${
                          feedSubscribed
                            ? 'border-pine text-pine bg-canvas hover:bg-surface-sunken'
                            : 'border-edge-subtle text-ink hover:border-ink hover:bg-canvas'
                        }`}
                      >
                        {feedSubscribed ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Connected · Feed
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            Preview &amp; Connect feed
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openExternalLink(pin.url)}
                      className="hw-touch inline-flex items-center gap-1 kicker text-ink-secondary hover:text-ink px-1.5 py-1"
                    >
                      Source
                      <ExternalLink className="w-3 h-3" />
                    </button>
                    {isOwner && (
                      <button
                        type="button"
                        disabled={unpinningId === pin.id}
                        onClick={() => handleUnpin(pin)}
                        className="hw-touch inline-flex items-center gap-1 kicker text-ink-muted hover:text-signal pl-2 pr-0 py-1 ml-auto"
                        title="Remove from clipped links"
                      >
                        {unpinningId === pin.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <X className="w-3 h-3" />
                        )}
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      <section data-scout-panel="true" className="border-y border-edge-subtle bg-canvas">
        <button
          type="button"
          onClick={() => setScoutOpen((v) => !v)}
          aria-expanded={scoutOpen}
          className="w-full min-h-[44px] pl-4 lg:pl-6 pr-4 py-3 hover:bg-surface-sunken transition-colors flex items-center justify-between gap-3 text-left"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
            <Globe className="w-3.5 h-3.5 text-pine shrink-0" />
            <span className="text-sm font-medium text-ink-secondary">Find more on the web</span>
            <span className="hidden sm:inline text-xs text-ink-muted">Search outside your feeds</span>
          </div>
          <span className="kicker inline-flex items-center gap-1 shrink-0">
            {scoutOpen ? (
              <>
                Hide <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                Open <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </span>
        </button>

        {scoutOpen && (
          <div className="border-t border-edge">
            {/* Compact Scout query & source filter bar so № 001 sits visibly above the 1440×900 fold */}
            <div className="bg-surface-sunken border-b border-edge-subtle space-y-1.5 py-2">
              <div className="pl-4 lg:pl-6 pr-4 flex flex-col lg:flex-row lg:items-center gap-2">
                <form
                  onSubmit={handleScoutSubmit}
                  className="flex flex-row items-center gap-2 lg:w-80 xl:w-96 shrink-0"
                >
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={scoutQuery}
                      onChange={(e) => setScoutQuery(e.target.value)}
                      placeholder="Search outside your feeds…"
                      className="field field-mono text-[16px] lg:text-xs py-1 pl-8"
                    />
                  </div>
                <button
                  type="submit"
                  disabled={scoutLoading || scoutQuery.trim().length < 2}
                  className="hw-touch inline-flex items-center justify-center gap-1.5 border border-ink bg-canvas text-ink hover:bg-ink hover:text-canvas font-mono uppercase tracking-[0.08em] text-[11px] px-3 py-1 transition-colors disabled:opacity-45 shrink-0"
                >
                  {scoutLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Searching…
                    </>
                  ) : (
                    'Search'
                  )}
                </button>
              </form>

              <span className="hidden lg:block h-6 w-px bg-edge-subtle shrink-0" aria-hidden="true" />

              <div className="scroll-fade-x scroll-fade-x--sunken min-w-0 flex-1">
                <div className="flex items-center gap-1.5 overflow-x-auto pr-10">
                  {orderedScoutSources.map((src) => {
                    const active = scoutSource === src.id;
                    const unavailReason = scoutUnavailableSources[src.id];
                    return (
                      <button
                        key={src.id}
                        type="button"
                        aria-pressed={active}
                        title={unavailReason || undefined}
                        onClick={() => setScoutSource(src.id)}
                        className={`hw-touch shrink-0 font-mono text-[11px] uppercase tracking-[0.06em] px-2.5 py-1 border whitespace-nowrap transition-colors ${
                          active
                            ? 'border-ink bg-ink text-canvas'
                            : unavailReason
                            ? 'border-dashed border-edge-subtle dark:border-edge bg-canvas text-ink-muted  hover:border-ink hover:text-ink'
                            : 'border-edge-subtle bg-canvas text-ink-secondary hover:border-ink hover:text-ink'
                        }`}
                      >
                          {src.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {scoutStatusSummary &&
                (scoutStatusSummary.visible.length > 0 ||
                  scoutStatusSummary.unavailable.length > 0) && (
                  <div className="pl-4 lg:pl-6 pr-4 py-0.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
                    <div className="kicker flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      {scoutStatusSummary.visible.map((src) => (
                        <span
                          key={src.source}
                          className={`whitespace-nowrap ${src.count > 0 ? 'text-ink' : 'text-ink-muted'}`}
                        >
                          {src.label} ({src.count})
                        </span>
                      ))}
                    </div>
                    {scoutStatusSummary.unavailable.length > 0 && (
                      <span
                        className="font-mono text-[10px] tracking-[0.04em] text-ink-faint truncate max-w-full"
                        title={scoutStatusSummary.unavailable
                          .map((u) =>
                            u.reason ? `${u.label}: ${u.reason}` : `${u.label}: unavailable`
                          )
                          .join(' · ')}
                      >
                        {scoutStatusSummary.unavailable.map((u) => u.label).join(' / ')}{' '}
                        {scoutStatusSummary.unavailable.some((u) =>
                          /key|token|auth/i.test(u.reason || '')
                        )
                          ? 'need API keys'
                          : 'paused'}
                      </span>
                    )}
                  </div>
                )}
            </div>

            {/* Scout results — clean 2-row skeleton while loading, then unified HumanWebResultRow */}
            {scoutLoading ? (
              <div className="divide-y divide-edge-subtle" aria-busy="true">
                {[0, 1].map((row) => (
                  <div
                    key={row}
                    className="grid grid-cols-1 sm:grid-cols-[4.25rem_1fr] lg:grid-cols-[4.5rem_1fr] px-4 sm:px-0 py-3.5"
                  >
                    <div className="hidden sm:flex items-start pl-3 pr-2 border-r border-edge-subtle">
                      <span className="stamp text-ink-faint">{stamp(row)}</span>
                    </div>
                    <div className="sm:pl-4 sm:pr-4 space-y-2 max-w-2xl">
                      <div className="flex items-center gap-2">
                        <div className="skeleton h-4 w-24" />
                        <div className="skeleton h-4 w-32" />
                      </div>
                      <div className="skeleton skeleton-title" />
                      <div className="skeleton skeleton-text" />
                      <div className="skeleton skeleton-text-short" />
                    </div>
                  </div>
                ))}
              </div>
            ) : scoutError ? (
              <div className="pl-4 lg:pl-6 pr-4 py-6 text-sm text-ink-secondary">
                {scoutError}
              </div>
            ) : !scoutData || scoutData.articles.length === 0 ? (
              <div className="pl-4 lg:pl-6 pr-4 py-6 text-sm text-ink-secondary">
                No outside essays matched <span className="font-mono text-ink">{scoutActiveQuery}</span>. Try editing the topic terms above.
              </div>
            ) : (
              <div>
                {scoutData.articles.map((art, idx) => {
                  const alreadyPinned = pinnedUrlSet.has(normalizeUrl(art.url));
                  const pinningThis = pinningScoutUrl === art.url;
                  const isFeedSubscribed =
                    Boolean(art.feedUrl) && subscribedFeedUrlSet.has(normalizeUrl(art.feedUrl));

                  const ownerPinControl = isOwner ? (
                    alreadyPinned ? (
                      <span className="hw-touch inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em] px-2.5 py-1.5 border border-pine text-pine">
                        <Check className="w-3.5 h-3.5" />
                        Clipped
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(pinningScoutUrl)}
                        onClick={() => handlePinScoutArticle(art)}
                        className="hw-touch inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em] px-2.5 py-1.5 border border-edge-subtle bg-canvas text-ink hover:border-ink hover:bg-surface-sunken transition-colors disabled:opacity-50"
                      >
                        {pinningThis ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Clipping…
                          </>
                        ) : (
                          <>
                            <Pin className="w-3.5 h-3.5" />
                            Clip to this lens
                          </>
                        )}
                      </button>
                    )
                  ) : undefined;

                  return (
                    <HumanWebResultRow
                      key={art.id}
                      article={art}
                      index={idx}
                      isSubscribed={isFeedSubscribed || art.isSubscribed}
                      onRead={(a) =>
                        openExternalArticle({
                          url: a.url,
                          title: a.title,
                          badges: a.badges,
                          feedUrl: a.feedUrl,
                          siteName: a.siteName,
                          excerpt: a.excerpt,
                          author: a.author,
                          siteUrl: a.siteUrl,
                          publishedAt: a.publishedAt,
                          discussionUrl: a.discussionUrl,
                        })
                      }
                      onPreviewFeed={(feedUrl) => openPreview(feedUrl)}
                      pinControl={ownerPinControl}
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
