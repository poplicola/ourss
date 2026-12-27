import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  discover as discoverApi,
  search as searchApi,
  type HumanWebArticle,
  type OpenWebSearchResponse,
  type OpenWebSourceFilter,
  type SearchResponse,
} from '../../lib/api';
import {
  formatOpenWebAttribution,
  parseOpenWebDirective,
} from './searchSyntax';

interface UseSearchQueriesOptions {
  token: string | null;
  query: string;
  isInteractiveSheet: boolean;
  onQueryCleared: () => void;
}

export function useSearchQueries({
  token,
  query,
  isInteractiveSheet,
  onQueryCleared,
}: UseSearchQueriesOptions) {
  const searchSeqRef = useRef(0);
  const openWebSeqRef = useRef(0);
  const onQueryClearedRef = useRef(onQueryCleared);
  onQueryClearedRef.current = onQueryCleared;

  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [manualBeyondFeeds, setManualBeyondFeeds] = useState(false);
  const [openWebLoading, setOpenWebLoading] = useState(false);
  const [openWebResults, setOpenWebResults] = useState<OpenWebSearchResponse | null>(null);
  const [openWebError, setOpenWebError] = useState<string | null>(null);
  const [activeResultIdx, setActiveResultIdx] = useState(-1);

  async function loadMoreArticles() {
    if (!token || !results?.hasMore || searching) return;
    const seq = searchSeqRef.current;
    setSearching(true);
    try {
      const page = await searchApi.query(token, {
        q: query.trim(),
        offset: results.offset + results.limit,
        limit: results.limit,
      });
      if (seq !== searchSeqRef.current) return;
      const seen = new Set(results.articles.map((article) => article.id));
      setResults({
        ...results,
        total: page.total,
        offset: page.offset,
        hasMore: page.hasMore,
        articles: [...results.articles, ...page.articles.filter((article) => !seen.has(article.id))],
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
      setManualBeyondFeeds(false);
      onQueryClearedRef.current();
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

  const openWebHits: HumanWebArticle[] = useMemo(
    () => (beyondFeedsActive ? (openWebResults?.articles || []).slice(0, 6) : []),
    [beyondFeedsActive, openWebResults]
  );

  const openWebAttribution = useMemo(
    () => formatOpenWebAttribution(openWebResults),
    [openWebResults]
  );

  return {
    searching,
    results,
    loadMoreArticles,
    manualBeyondFeeds,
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
  };
}
