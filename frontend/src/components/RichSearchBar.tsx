import 'rich-input';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  search as searchApi,
  feeds as feedsApi,
  lenses as lensesApi,
  type FeedCadence,
  type HumanWebArticle,
  type SavedLens,
  type SearchArticleResult,
  type SearchPersonResult,
} from '../lib/api';
import {
  useAuthStore,
  useExternalArticleStore,
  useFeedPreviewStore,
  useFeedsStore,
  useLensesStore,
  useSearchFacetsStore,
} from '../store/useStore';
import type { RichInputElement } from '../types/rich-input';
import toast from 'react-hot-toast';
import {
  buildOpenWebDiscoverUrl,
  extractCustomTopicValues,
  mergeDiscoveryRows,
  parseOpenWebDirective,
  suggestLensName,
} from './search/searchSyntax';
import {
  bindRichInputEvents,
  syncAllNegatedValueHighlights,
  syncDatalists,
} from './search/richInputDom';
import { useSearchQueries } from './search/useSearchQueries';
import SearchResultsPopover from './search/SearchResultsPopover';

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
  const explicitArrowRef = useRef(false);

  const [isFocused, setIsFocused] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(variant === 'modal');
  const [popoverActive, setPopoverActive] = useState(false);
  const [connectingUrls, setConnectingUrls] = useState<Set<string>>(new Set());
  const [connectedUrls, setConnectedUrls] = useState<Set<string>>(new Set());

  // Save as Lens inline form state
  const [showSaveLens, setShowSaveLens] = useState(false);
  const [lensName, setLensName] = useState('');
  const [lensDescription, setLensDescription] = useState('');
  const [lensCadence, setLensCadence] = useState<FeedCadence>('lens');
  const [lensShared, setLensShared] = useState(false);
  const [savingLens, setSavingLens] = useState(false);

  const isInteractiveSheet = variant === 'topbar' || variant === 'modal';

  const {
    searching,
    results,
    loadMoreArticles,
    setManualBeyondFeeds,
    explicitOpenWebSource,
    cleanOpenWebQuery,
    beyondFeedsActive,
    openWebLoading,
    openWebResults,
    openWebError,
    openWebHits,
    openWebAttribution,
    activeResultIdx,
    setActiveResultIdx,
  } = useSearchQueries({
    token,
    query,
    isInteractiveSheet,
    onQueryCleared: () => setShowSaveLens(false),
  });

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
  }, [variant, sheetOpen, setManualBeyondFeeds]);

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

  const mergedDiscovery = useMemo(
    () => mergeDiscoveryRows(results, subscribedUrlSet),
    [results, subscribedUrlSet]
  );

  function openExternalHit(item: HumanWebArticle) {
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
  }

  const navigableActions = useMemo(() => {
    const libraryActions: Array<{ id: string; run: () => void }> = [];
    for (const a of results?.articles || []) {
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
      run: () => openExternalHit(item),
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
    return bindRichInputEvents({
      el,
      latestRef,
      explicitArrowRef,
      setPopoverActive,
      setSheetOpen,
      setShowSaveLens,
      setIsFocused,
      setActiveResultIdx,
    });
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
  const articleHits: SearchArticleResult[] = results?.articles || [];
  const peopleHits: SearchPersonResult[] = (results?.people || []).slice(0, 4);
  const lensHits: SavedLens[] = (results?.lenses || []).slice(0, 4);
  const hasAnyResults =
    articleHits.length > 0 ||
    mergedDiscovery.length > 0 ||
    peopleHits.length > 0 ||
    lensHits.length > 0 ||
    openWebHits.length > 0;

  const popoverBody = (
    <SearchResultsPopover
      variant={variant}
      query={query}
      hasQuery={hasQuery}
      myLenses={myLenses}
      communityLenses={communityLenses}
      searching={searching}
      results={results}
      articleHits={articleHits}
      mergedDiscovery={mergedDiscovery}
      peopleHits={peopleHits}
      lensHits={lensHits}
      hasAnyResults={hasAnyResults}
      beyondFeedsActive={beyondFeedsActive}
      explicitOpenWebSource={explicitOpenWebSource}
      cleanOpenWebQuery={cleanOpenWebQuery}
      openWebAttribution={openWebAttribution}
      openWebLoading={openWebLoading}
      openWebError={openWebError}
      openWebResults={openWebResults}
      openWebHits={openWebHits}
      connectingUrls={connectingUrls}
      activeResultIdx={activeResultIdx}
      showSaveLens={showSaveLens}
      lensName={lensName}
      lensDescription={lensDescription}
      lensCadence={lensCadence}
      lensShared={lensShared}
      savingLens={savingLens}
      onHoverIndex={setActiveResultIdx}
      onInsertStarterToken={insertStarterToken}
      onOpenLens={(lensId) => {
        closePanel();
        navigate(`/lens/${lensId}`);
      }}
      onOpenDiscover={() => {
        closePanel();
        navigate('/discover');
      }}
      onOpenOpenWebDiscover={() => {
        closePanel();
        navigate(buildOpenWebDiscoverUrl(cleanOpenWebQuery, explicitOpenWebSource));
      }}
      onToggleBeyondFeeds={() => {
        if (explicitOpenWebSource) {
          setManualBeyondFeeds(false);
          setQueryValue(cleanOpenWebQuery);
          if (richRef.current) richRef.current.value = cleanOpenWebQuery;
        } else {
          setManualBeyondFeeds((v) => !v);
        }
      }}
      onEnableBeyondFeeds={() => setManualBeyondFeeds(true)}
      onCommitSearch={commitSearch}
      onOpenArticle={(articleId) => {
        closePanel();
        navigate(`/article/${articleId}`);
      }}
      onLoadMoreArticles={loadMoreArticles}
      onPreviewFeed={(url) => {
        closePanel();
        openPreview(url);
      }}
      onQuickConnect={handleQuickConnect}
      onOpenPerson={(personId) => {
        closePanel();
        navigate(`/user/${personId}`);
      }}
      onSeePersonFeeds={(username) => {
        closePanel();
        navigate(`/discover?q=${encodeURIComponent(`readby:@${username}`)}`);
      }}
      onOpenExternalArticle={openExternalHit}
      onToggleSaveLens={() => {
        if (!showSaveLens && !lensName) {
          setLensName(suggestLensName(query));
        }
        setShowSaveLens((prev) => !prev);
      }}
      onCloseSaveLens={() => setShowSaveLens(false)}
      onLensNameChange={setLensName}
      onLensDescriptionChange={setLensDescription}
      onLensCadenceChange={setLensCadence}
      onLensSharedChange={setLensShared}
      onSaveLens={handleSaveLens}
    />
  );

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
          {popoverBody}
        </div>
      )}

      {/* Modal full-height scrollable results sheet — cleanly hidden while autocomplete popover is open */}
      {variant === 'modal' && !popoverActive && (
        <div className="flex-1 min-h-0 border-t border-edge overflow-y-auto">
          {popoverBody}
        </div>
      )}
    </div>
  );
}
