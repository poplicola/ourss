import {
  ArrowRight,
  BookmarkPlus,
  Compass,
  Globe,
  Loader2,
} from 'lucide-react';
import type {
  FeedCadence,
  HumanWebArticle,
  OpenWebSearchResponse,
  OpenWebSourceFilter,
  SavedLens,
  SearchArticleResult,
  SearchPersonResult,
  SearchResponse,
} from '../../lib/api';
import {
  QUICK_SYNTAX_HINTS,
  formatLensSchedule,
  openWebSourceLabel,
  type MergedDiscoveryRow,
} from './searchSyntax';
import OpenWebResultsSection from './OpenWebResultsSection';
import DiscoveryResultsSection from './DiscoveryResultsSection';
import {
  ArticlesResultsSection,
  PeopleLensesResultsSection,
} from './LibraryResultsSection';
import SaveLensForm from './SaveLensForm';

export interface SearchResultsPopoverProps {
  variant: 'topbar' | 'inline' | 'lens' | 'modal';
  query: string;
  hasQuery: boolean;
  myLenses: SavedLens[];
  communityLenses: SavedLens[];
  searching: boolean;
  results: SearchResponse | null;
  articleHits: SearchArticleResult[];
  mergedDiscovery: MergedDiscoveryRow[];
  peopleHits: SearchPersonResult[];
  lensHits: SavedLens[];
  hasAnyResults: boolean;
  beyondFeedsActive: boolean;
  explicitOpenWebSource: OpenWebSourceFilter | null;
  cleanOpenWebQuery: string;
  openWebAttribution: string;
  openWebLoading: boolean;
  openWebError: string | null;
  openWebResults: OpenWebSearchResponse | null;
  openWebHits: HumanWebArticle[];
  connectingUrls: Set<string>;
  activeResultIdx: number;
  showSaveLens: boolean;
  lensName: string;
  lensDescription: string;
  lensCadence: FeedCadence;
  lensShared: boolean;
  savingLens: boolean;
  onHoverIndex: (idx: number) => void;
  onInsertStarterToken: (tokenStr: string, immediate?: boolean) => void;
  onOpenLens: (lensId: string) => void;
  onOpenDiscover: () => void;
  onOpenOpenWebDiscover: () => void;
  onToggleBeyondFeeds: () => void;
  onEnableBeyondFeeds: () => void;
  onCommitSearch: (val: string) => void;
  onOpenArticle: (articleId: string) => void;
  onLoadMoreArticles: () => void;
  onPreviewFeed: (url: string) => void;
  onQuickConnect: (url: string) => void;
  onOpenPerson: (personId: string) => void;
  onSeePersonFeeds: (username: string) => void;
  onOpenExternalArticle: (item: HumanWebArticle) => void;
  onToggleSaveLens: () => void;
  onCloseSaveLens: () => void;
  onLensNameChange: (val: string) => void;
  onLensDescriptionChange: (val: string) => void;
  onLensCadenceChange: (cadence: FeedCadence) => void;
  onLensSharedChange: (shared: boolean) => void;
  onSaveLens: (e: React.FormEvent) => void;
}

export default function SearchResultsPopover({
  variant,
  query,
  hasQuery,
  myLenses,
  communityLenses,
  searching,
  results,
  articleHits,
  mergedDiscovery,
  peopleHits,
  lensHits,
  hasAnyResults,
  beyondFeedsActive,
  explicitOpenWebSource,
  cleanOpenWebQuery,
  openWebAttribution,
  openWebLoading,
  openWebError,
  openWebResults,
  openWebHits,
  connectingUrls,
  activeResultIdx,
  showSaveLens,
  lensName,
  lensDescription,
  lensCadence,
  lensShared,
  savingLens,
  onHoverIndex,
  onInsertStarterToken,
  onOpenLens,
  onOpenDiscover,
  onOpenOpenWebDiscover,
  onToggleBeyondFeeds,
  onEnableBeyondFeeds,
  onCommitSearch,
  onOpenArticle,
  onLoadMoreArticles,
  onPreviewFeed,
  onQuickConnect,
  onOpenPerson,
  onSeePersonFeeds,
  onOpenExternalArticle,
  onToggleSaveLens,
  onCloseSaveLens,
  onLensNameChange,
  onLensDescriptionChange,
  onLensCadenceChange,
  onLensSharedChange,
  onSaveLens,
}: SearchResultsPopoverProps) {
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
                onClick={() => onInsertStarterToken(item.token, item.immediate)}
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
                onClick={() => onOpenLens(lens.id)}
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
            onClick={onOpenDiscover}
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

  const articlesStartIndex = explicitOpenWebSource ? openWebHits.length : 0;
  const discoveryStartIndex = articlesStartIndex + articleHits.length;
  const peopleStartIndex = discoveryStartIndex + mergedDiscovery.length;
  const lensesStartIndex = peopleStartIndex + peopleHits.length;
  const openWebStartIndex = explicitOpenWebSource
    ? 0
    : lensesStartIndex + lensHits.length;

  const openWebSection = beyondFeedsActive ? (
    <OpenWebResultsSection
      cleanOpenWebQuery={cleanOpenWebQuery}
      openWebAttribution={openWebAttribution}
      openWebLoading={openWebLoading}
      openWebError={openWebError}
      openWebResults={openWebResults}
      openWebHits={openWebHits}
      startIndex={openWebStartIndex}
      activeResultIdx={activeResultIdx}
      onHoverIndex={onHoverIndex}
      onOpenArticle={onOpenExternalArticle}
      onPreviewFeed={onPreviewFeed}
      onOpenInDiscover={onOpenOpenWebDiscover}
    />
  ) : null;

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
          onClick={onToggleBeyondFeeds}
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
      {explicitOpenWebSource && openWebSection}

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
                onClick={onEnableBeyondFeeds}
                className="btn hw-touch border-pine text-pine min-h-0 py-1.5 text-[11px]"
              >
                <Globe className="w-3.5 h-3.5" />
                Search beyond your feeds
              </button>
            )}
            <button
              type="button"
              onClick={() => onCommitSearch(query)}
              className="btn btn-connect hw-touch min-h-0 py-1.5 text-[11px]"
            >
              Explore Discover for "{query.trim()}" <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 1. Articles & Passages */}
      <ArticlesResultsSection
        articles={articleHits}
        total={results?.total ?? articleHits.length}
        hasMore={Boolean(results?.hasMore)}
        searching={searching}
        startIndex={articlesStartIndex}
        activeResultIdx={activeResultIdx}
        onHoverIndex={onHoverIndex}
        onOpenArticle={onOpenArticle}
        onLoadMore={onLoadMoreArticles}
      />

      {/* 2. Discover & Connect */}
      <DiscoveryResultsSection
        items={mergedDiscovery}
        startIndex={discoveryStartIndex}
        activeResultIdx={activeResultIdx}
        connectingUrls={connectingUrls}
        onHoverIndex={onHoverIndex}
        onPreviewFeed={onPreviewFeed}
        onQuickConnect={onQuickConnect}
      />

      {/* 3. People & Lenses */}
      <PeopleLensesResultsSection
        people={peopleHits}
        lenses={lensHits}
        peopleStartIndex={peopleStartIndex}
        lensesStartIndex={lensesStartIndex}
        activeResultIdx={activeResultIdx}
        onHoverIndex={onHoverIndex}
        onOpenPerson={onOpenPerson}
        onSeePersonFeeds={onSeePersonFeeds}
        onOpenLens={onOpenLens}
      />

      {/* 4. Opt-in Human Web ("Beyond your feeds") when manually toggled (non-prefixed queries keep library #1) */}
      {!explicitOpenWebSource && openWebSection}

      {/* Inline Save-as-Lens form */}
      {showSaveLens && (
        <SaveLensForm
          lensName={lensName}
          lensDescription={lensDescription}
          lensCadence={lensCadence}
          lensShared={lensShared}
          savingLens={savingLens}
          onClose={onCloseSaveLens}
          onLensNameChange={onLensNameChange}
          onLensDescriptionChange={onLensDescriptionChange}
          onLensCadenceChange={onLensCadenceChange}
          onLensSharedChange={onLensSharedChange}
          onSubmit={onSaveLens}
        />
      )}

      {/* Footer strip */}
      <div className="px-4 py-2.5 bg-canvas flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={onToggleSaveLens}
            className="inline-flex items-center gap-1.5 kicker text-ink hover:text-accent-600"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            Save as Lens
          </button>
          <button
            type="button"
            onClick={() => onCommitSearch(query)}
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
}
