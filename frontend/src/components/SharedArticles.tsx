import SinceLastVisitStrip, { type FriendsRecapData } from './SinceLastVisitStrip';
import ReportButton from './ReportButton';
import FriendsRail from './FriendsRail';
import { communityAssetUrl, communityOrigin } from '../lib/community';
import { copyLink } from '../lib/native';
import { Fragment, useEffect, useMemo, useState, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Heart, ExternalLink, Trash2, ChevronLeft, ChevronRight, Link2, Plus, MessageSquare } from 'lucide-react';
import { useAuthStore, useArticlesStore, useLikedArticlesStore, useFeedsStore, useFeedPreviewStore, useSearchFacetsStore } from '../store/useStore';
import { social as socialApi, articles as articlesApi, discover as discoverApi, type PopularFeedItem } from '../lib/api';
import { renderMentionsAsLinks } from '../utils/renderMentions';
import { openExternalLink } from '../utils/openExternalLink';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge } from '../utils/age';
import { isTextInputEvent } from '../utils/isTextInputEvent';
import { isClipFeedUrl } from '../utils/clipFeed';
import { SharedArticleSkeleton } from './Skeleton';
import ShareLinkModal from './ShareLinkModal';
import toast from 'react-hot-toast';

interface ConversationParticipant {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
}

// One row of the Table feed: an article people here have shared or commented
// on, with the most recent share or comment and active participant metadata.
interface SharedArticle {
  latest: {
    kind: 'share' | 'comment';
    id: string;
    at: string;
    text?: string | null;
    quote?: string | null;
    isReply?: boolean;
    isPublic?: boolean;
    user: ConversationParticipant;
  };
  commentCount?: number;
  lastCommentAt?: string | null;
  participants?: ConversationParticipant[];
  recentComments?: Array<{
    id: string;
    content: string;
    quote?: string | null;
    createdAt: string;
    isReply?: boolean;
    user: ConversationParticipant;
  }>;
  myShareId: string | null;
  myShareIsPublic?: boolean;
  shareId?: string | null;
  shareIsPublic?: boolean;
  article: {
    id: string;
    title: string;
    excerpt?: string;
    url: string;
    imageUrl?: string;
    publishedAt?: string;
    isLiked: boolean;
    feed: {
      id?: string;
      title: string;
      url?: string;
      siteUrl?: string | null;
    };
    _count: {
      comments: number;
      shares: number;
      likes: number;
    };
  };
}

function noteCount(row: SharedArticle) {
  return row.commentCount ?? row.article._count.comments;
}

export default function SharedArticles() {
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token)!;
  const user = useAuthStore((state) => state.user)!;
  const updateArticle = useArticlesStore((state) => state.updateArticle);
  const sharedArticles = useArticlesStore((state) => state.sharedArticles);
  const setSharedArticles = useArticlesStore((state) => state.setSharedArticles);
  const setCurrentContext = useArticlesStore((state) => state.setCurrentContext);
  const subscribedFeeds = useFeedsStore((state) => state.feeds);
  const openFeedPreview = useFeedPreviewStore((state) => state.openPreview);
  const facets = useSearchFacetsStore((state) => state.facets);
  const { addLikedArticle, removeLikedArticle, isArticleLiked } = useLikedArticlesStore();
  const [pageShares, setSharedArticleShares] = useState<SharedArticle[]>([]);
  const [communityFeeds, setCommunityFeeds] = useState<PopularFeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const showShareLinkModal = shareUrl !== null;
  const [newArticleId, setNewArticleId] = useState<string | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const [showUnshareConfirm, setShowUnshareConfirm] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [users, setUsers] = useState<any[]>([]);
  const articleRefs = useRef<(HTMLElement | null)[]>([]);
  const [currentOffset, setCurrentOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const { pathname, search } = useLocation();
  const view = new URLSearchParams(search).get('view');
  const viewFilter = view === 'discussions' || view === 'shares' ? view : 'all';

  const prevViewFilterRef = useRef(viewFilter);

  useEffect(() => {
    if (prevViewFilterRef.current === viewFilter) return;
    prevViewFilterRef.current = viewFilter;
    setCurrentOffset(0);
    const scroller = tableRef.current?.closest('.app-content');
    if (scroller) scroller.scrollTop = 0;
  }, [viewFilter]);

  useEffect(() => {
    if (pathname !== '/friends' || showShareLinkModal || showUnshareConfirm) return;
    function handlePaste(event: ClipboardEvent) {
      if (window.matchMedia('(pointer: coarse) and (max-width: 767px)').matches ||
          event.defaultPrevented || isTextInputEvent() ||
          document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .backdrop-animate') ||
          event.composedPath().some(node => node instanceof Element &&
            node.matches('input, textarea, select, rich-input, [contenteditable]'))) return;
      const text = event.clipboardData?.getData('text/plain').trim();
      if (!text || !/^https?:\/\/[^/?#\s\\][^\s\\]*$/i.test(text)) return;
      try {
        const url = new URL(text);
        if (!url.hostname.includes('.') || url.username || url.password) return;
      } catch {
        return;
      }
      event.preventDefault();
      setShareUrl(text);
    }
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [pathname, showShareLinkModal, showUnshareConfirm]);
  const PAGE_SIZE = 50;

  const [visit, setVisit] = useState<{
    token: string;
    recap: FriendsRecapData;
    mark: () => void;
  } | null>(null);
  const recap = currentOffset === 0 && visit?.token === token ? visit.recap : null;

  const [showAll, setShowAll] = useState(false);
  const hasRecap = Boolean(viewFilter === 'all' && recap?.lastVisitAt && recap.highlights?.length);
  const discussions = useMemo(
    () => pageShares.filter(row => noteCount(row) > 0),
    [pageShares]
  );
  // Keep the full threads inline when the recap would otherwise hide them.
  const lead = useMemo(() => {
    if (viewFilter !== 'all' || currentOffset !== 0) return null;
    const justShared = pageShares.find(row => row.article.id === newArticleId);
    if (justShared) return justShared;
    const highlights = new Set((recap?.highlights ?? []).map(item => item.articleId));
    const recent = discussions.filter(row => highlights.has(row.article.id));
    return recent.length
      ? recent.reduce((best, row) => noteCount(row) > noteCount(best) ? row : best)
      : discussions[0];
  }, [discussions, recap, currentOffset, viewFilter, pageShares, newArticleId]);

  const sharedArticleShares = useMemo(() => {
    if (viewFilter === 'discussions') {
      // Older servers may return a mixed page even for a filtered request.
      return discussions;
    }
    if (lead) return [lead, ...pageShares.filter(row => row !== lead)];
    if (!hasRecap || !recap || showAll) return pageShares;
    const featured = new Set(recap.highlights.slice(0, 3).map(item => item.articleId));
    const remaining = pageShares.filter(row => !featured.has(row.article.id));
    return remaining.length ? remaining : pageShares.slice(0, 1);
  }, [hasRecap, recap, showAll, pageShares, lead, viewFilter, discussions]);

  useEffect(() => {
    if (!token || currentOffset !== 0) return;
    let cancelled = false;
    setShowAll(false);
    setVisit(null);
    socialApi.getSinceLastVisit(token).then(data => {
      if (cancelled) return;
      let marked = false;
      function mark() {
        if (marked) return;
        marked = true;
        socialApi.markFriendsVisited(token).catch(() => { marked = false; });
      }
      setVisit({ token, recap: data, mark });
    }).catch(() => {
      // Keep the previous timestamp if the optional recap could not load.
    });
    return () => { cancelled = true; };
  }, [token, currentOffset]);

  useEffect(() => {
    if (!visit || !recap || loading || viewFilter !== 'all') return;
    // Only advance the timestamp once the feed and recap are on screen.
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(visit.mark, 6000);
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [visit, recap, loading, viewFilter]);

  function handleDismissRecap() {
    visit?.mark();
    setVisit(null);
  }

  // A comment row opens the article at that comment; a share row opens the article.
  function openConversation(share: SharedArticle) {
    navigate(share.latest.kind === 'comment'
      ? `/article/${share.article.id}?comment=${share.latest.id}`
      : `/article/${share.article.id}`);
  }

  useEffect(() => {
    let cancelled = false;
    async function loadSharedArticles() {
      setLoading(true);
      try {
        // Untyped from the API; the store wants full articles and these rows carry them.
        const shares = await socialApi.getConversations(token, {
          limit: PAGE_SIZE,
          offset: currentOffset,
          view: viewFilter,
        });
        if (cancelled) return;
        setSharedArticleShares(shares);
        setHasMore(shares.length === PAGE_SIZE);

        const articles = shares.map(share => share.article);
        setSharedArticles(articles);
        setCurrentContext('shared');

        shares.forEach(share => {
          if (share.article.isLiked) {
            addLikedArticle(share.article.id);
          }
        });

        if (currentOffset > 0) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } catch {
        if (!cancelled) toast.error('Failed to load shared articles');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadSharedArticles();
    return () => { cancelled = true; };
  }, [token, currentOffset, reloadTick, viewFilter, addLikedArticle, setSharedArticles, setCurrentContext]);

  useEffect(() => {
    async function loadUsers() {
      try {
        const allUsers = await socialApi.getAllUsers(token);
        setUsers(allUsers);
      } catch (error) {
        console.error('Failed to load users for mentions:', error);
      }
    }

    loadUsers();
  }, [token]);

  // Background lookup of community feed URLs so Friends cards can preview unsubscribed feeds in 1 click
  useEffect(() => {
    let cancelled = false;
    discoverApi
      .popular(token, 100)
      .then((res) => {
        if (!cancelled && Array.isArray(res?.feeds)) {
          setCommunityFeeds(res.feeds);
        }
      })
      .catch(() => {
        // Optional enrichment; fallback resolves via article detail on click
      });
    return () => { cancelled = true; };
  }, [token]);

  const subscribedFeedIds = useMemo(
    () => new Set(subscribedFeeds.map((f) => f.feed.id)),
    [subscribedFeeds]
  );

  const { feedUrlById, feedUrlByTitle } = useMemo(() => {
    const byId = new Map<string, string>();
    const byTitle = new Map<string, string>();
    const register = (id?: string, title?: string, url?: string | null) => {
      if (!url) return;
      if (id && !byId.has(id)) byId.set(id, url);
      if (title) {
        const key = title.trim().toLowerCase();
        if (key && !byTitle.has(key)) byTitle.set(key, url);
      }
    };
    subscribedFeeds.forEach((sub) => register(sub.feed.id, sub.feed.title, sub.feed.url));
    facets?.feeds?.forEach((f) => register(f.id, f.title, f.url));
    communityFeeds.forEach((f) => register(f.id, f.title, f.url));
    return { feedUrlById: byId, feedUrlByTitle: byTitle };
  }, [subscribedFeeds, facets, communityFeeds]);

  function resolveFeedUrl(share: SharedArticle): string | null {
    const feed = share.article.feed;
    if (isClipFeedUrl(feed.url)) return null;
    if (feed.url) return feed.url;
    if (feed.id && feedUrlById.has(feed.id)) return feedUrlById.get(feed.id)!;
    const titleKey = feed.title?.trim().toLowerCase();
    if (titleKey && feedUrlByTitle.has(titleKey)) return feedUrlByTitle.get(titleKey)!;
    if (feed.siteUrl) return feed.siteUrl;
    return null;
  }

  async function handlePreviewFeed(share: SharedArticle) {
    const knownUrl = resolveFeedUrl(share);
    if (knownUrl) {
      openFeedPreview(knownUrl);
      return;
    }
    try {
      const detail = await articlesApi.getOne(token, share.article.id);
      const fetchedUrl = detail?.feed?.url || detail?.feed?.siteUrl;
      if (fetchedUrl) {
        openFeedPreview(fetchedUrl);
        return;
      }
    } catch {
      // Fall through to Discover search
    }
    navigate(`/discover?q=${encodeURIComponent(share.article.feed.title)}`);
  }

  useEffect(() => {
    function handleKeyPress(e: KeyboardEvent) {
      if (isTextInputEvent(e) || showShareLinkModal || showUnshareConfirm) {
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'j':
        case 'arrowdown':
          e.preventDefault();
          setSelectedIndex(prev => Math.min(prev + 1, sharedArticleShares.length - 1));
          break;
        case 'k':
        case 'arrowup':
          e.preventDefault();
          setSelectedIndex(prev => Math.max(prev - 1, 0));
          break;
        case 'enter':
          if (e.defaultPrevented || (e.target instanceof Element && e.target.closest('[data-friends-recap], button, a'))) return;
          e.preventDefault();
          if (selectedIndex >= 0 && selectedIndex < sharedArticleShares.length) {
            openConversation(sharedArticleShares[selectedIndex]);
          }
          break;
        case 'l':
          e.preventDefault();
          if (selectedIndex >= 0 && selectedIndex < sharedArticleShares.length) {
            const articleId = sharedArticleShares[selectedIndex].article.id;
            handleToggleLike(articleId, isArticleLiked(articleId));
          }
          break;
        case 'escape':
          e.preventDefault();
          setSelectedIndex(-1);
          break;
      }
    }

    window.addEventListener('keydown', handleKeyPress);
    return () => window.removeEventListener('keydown', handleKeyPress);
  }, [sharedArticleShares, selectedIndex, navigate, isArticleLiked, showShareLinkModal, showUnshareConfirm]);

  useEffect(() => {
    setSelectedIndex(-1);
  }, [sharedArticleShares]);

  useEffect(() => {
    if (selectedIndex >= 0 && selectedIndex < articleRefs.current.length) {
      articleRefs.current[selectedIndex]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedIndex]);

  useEffect(() => {
    if (articleRefs.current.length !== sharedArticleShares.length) {
      articleRefs.current.length = sharedArticleShares.length;
    }
  }, [sharedArticleShares]);

  async function handleToggleLike(articleId: string, isLiked: boolean) {
    try {
      if (isLiked) {
        await articlesApi.unlike(token, articleId);
        removeLikedArticle(articleId);
      } else {
        await articlesApi.like(token, articleId);
        addLikedArticle(articleId);
      }

      setSharedArticleShares(prev =>
        prev.map(share =>
          share.article.id === articleId
            ? { ...share, article: { ...share.article, isLiked: !isLiked } }
            : share
        )
      );

      setSharedArticles(sharedArticles.map(article =>
        article.id === articleId ? { ...article, isLiked: !isLiked } : article
      ));

      updateArticle(articleId, { isLiked: !isLiked });
    } catch {
      toast.error('Failed to update article');
    }
  }

  async function handleMakeSharePublic(shareId: string) {
    try {
      await socialApi.updateShareVisibility(token, shareId, true);
      setSharedArticleShares(prev =>
        prev.map(item =>
          item.myShareId === shareId || item.shareId === shareId
            ? {
                ...item,
                myShareIsPublic: item.myShareId === shareId ? true : item.myShareIsPublic,
                shareIsPublic: item.shareId === shareId ? true : item.shareIsPublic,
                latest:
                  item.latest.kind === 'share' && item.latest.id === shareId
                    ? { ...item.latest, isPublic: true }
                    : item.latest,
              }
            : item
        )
      );
      toast.success('Now public — anyone with the link can view it');
    } catch {
      toast.error('Could not update share visibility');
    }
  }

  async function handleCopyOurssLink(share: SharedArticle) {
    const shareId = share.shareId || share.myShareId || (share.latest.kind === 'share' ? share.latest.id : null);
    const url = shareId
      ? `${communityOrigin()}/s/${shareId}`
      : `${communityOrigin()}/article/${share.article.id}`;
    const isPublic = Boolean(
      share.shareIsPublic ?? (share.latest.kind === 'share' ? share.latest.isPublic : false)
    );
    const canMakePublic = Boolean(share.myShareId && shareId === share.myShareId && !isPublic);

    try {
      await copyLink(url);
      if (isPublic) {
        toast.success('Public link copied');
      } else if (canMakePublic && share.myShareId) {
        const ownId = share.myShareId;
        toast(
          (t) => (
            <span className="flex items-center gap-3">
              <span>Link copied (members only)</span>
              <button
                type="button"
                onClick={() => {
                  toast.dismiss(t.id);
                  void handleMakeSharePublic(ownId);
                }}
                className="btn btn-ink min-h-0 py-1 px-2 whitespace-nowrap"
              >
                Make public
              </button>
            </span>
          ),
          { duration: 7000, id: `copy-share-${ownId}` }
        );
      } else {
        toast.success('Link copied (members only)');
      }
    } catch {
      toast.error('Could not copy link');
    }
  }

  async function handleUnshare(shareId: string) {
    try {
      await socialApi.deleteShare(token, shareId);
      // The piece may stay listed (someone commented on it), so ask the server again.
      setReloadTick((n) => n + 1);
      setShowUnshareConfirm(null);
      toast.success('Share removed');
    } catch {
      toast.error('Failed to unshare article');
    }
  }

  function handleMentionClick(username: string) {
    const target = users.find(u => u.username === username);
    if (target) {
      navigate(`/user/${target.id}`);
    }
  }

  function handlePreviousPage() {
    if (currentOffset > 0) {
      setCurrentOffset(prev => Math.max(0, prev - PAGE_SIZE));
      setSelectedIndex(-1);
    }
  }

  function handleNextPage() {
    if (hasMore) {
      setCurrentOffset(prev => prev + PAGE_SIZE);
      setSelectedIndex(-1);
    }
  }

  const visitSummary = (
    lead && hasRecap && recap ? (
      <section data-friends-recap aria-label="Since your last visit" className="flex flex-wrap items-center gap-x-3 px-4 lg:px-6 pt-3">
        <h2 className="text-base font-semibold text-ink">Since you were last here</h2>
        <span className="text-xs text-ink-muted">
          {recap.newSharesCount} {recap.newSharesCount === 1 ? 'share' : 'shares'} · {recap.newCommentsCount} {recap.newCommentsCount === 1 ? 'note' : 'notes'}
        </span>
        <button type="button" onClick={handleDismissRecap} className="ml-auto min-h-9 text-xs text-ink-muted hover:underline">Mark caught up</button>
      </section>
    ) : viewFilter === 'all' && (
      <SinceLastVisitStrip
        recap={recap}
        onDismiss={handleDismissRecap}
        onShowAll={pageShares.length ? () => setShowAll(true) : undefined}
      />
    )
  );

  const shareLinkButton = (
    <button
      type="button"
      onClick={() => setShareUrl('')}
      className="relative inline-flex h-9 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[3px] bg-pine px-3 max-[399px]:px-2.5 max-[359px]:px-2 text-[13px] font-semibold text-white hover:opacity-90 transition-opacity dark:bg-[#1E7A66] dark:text-white before:content-[''] before:absolute before:-inset-y-1 before:inset-x-0"
    >
      <Plus size={15} aria-hidden />
      Share a link
    </button>
  );

  return (
    <div ref={tableRef} className="bg-canvas page-transition min-h-full">
      <FriendsRail
        filter={viewFilter}
        onFilterChange={next => {
          setNewArticleId(null);
          navigate(next === 'all' ? '/friends' : `/friends?view=${next}`);
        }}
        action={shareLinkButton}
      />

      <div id="table-activity" aria-busy={loading}>
        {loading ? <SharedArticleSkeleton count={5} /> : (
          <>
            {sharedArticleShares.length === 0 ? (
              <div className="pl-4 lg:pl-6 pr-4 py-10 max-w-list">
                <h2 className="font-semibold text-ink">
                  {viewFilter === 'all' ? 'Nothing on the Table yet.' : viewFilter === 'discussions' ? 'No conversations yet.' : 'No shares yet.'}
                </h2>
                {viewFilter !== 'shares' && (
                  <p className="mt-1 text-ink-secondary">
                    {viewFilter === 'all' ? 'Share a link or bring an article over from Read.' : 'Open a shared article to leave the first note.'}
                  </p>
                )}
              </div>
            ) : (
              <div id="friends-conversations" tabIndex={-1} className="scroll-mt-24">
                {sharedArticleShares.map((share, index) => {
                  const selected = index === selectedIndex;
                  const liked = isArticleLiked(share.article.id);
                  const latest = share.latest;
                  const mine = latest.user.id === user.id;
                  const feedId = share.article.feed.id;
                  const isClippedLink = isClipFeedUrl(share.article.feed.url);
                  const knownFeedUrl = isClippedLink ? null : resolveFeedUrl(share);
                  const isSubscribedToFeed = !isClippedLink && Boolean(feedId && subscribedFeedIds.has(feedId));
                  const showPreviewCta = !isClippedLink && !isSubscribedToFeed && Boolean(knownFeedUrl);
                  return (
                    <Fragment key={share.article.id}>
                      <article
                        ref={(el) => { articleRefs.current[index] = el; }}
                        className={`grid grid-cols-[2.75rem_minmax(0,1fr)] lg:grid-cols-[3.75rem_minmax(0,1fr)] border-b border-edge-subtle border-l-2 ${
                          selected ? 'bg-surface-sunken border-l-accent' : 'border-l-transparent hover:bg-surface-sunken'
                        }`}
                      >
                        <div className="pl-3 lg:pl-6 pt-4">
                          {latest.user.avatar ? (
                            <img
                              src={communityAssetUrl(latest.user.avatar)}
                              alt={latest.user.username}
                              className="w-6 h-6 rounded-full object-cover avatar-duotone flex-shrink-0"
                            />
                          ) : (
                            <div
                              className="w-6 h-6 rounded-full text-canvas flex items-center justify-center font-mono text-[10px] font-medium flex-shrink-0"
                              style={{ backgroundColor: 'color-mix(in srgb, var(--ink) 86%, var(--paper))' }}
                            >
                              {latest.user.username[0].toUpperCase()}
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 [overflow-wrap:anywhere] pl-1 lg:pl-2 pr-4 lg:pr-6 py-4 max-w-[60rem] w-full">
                          <div className="text-[13px] text-ink-muted flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <button
                              type="button"
                              onClick={() => navigate(`/user/${latest.user.id}`)}
                              className="font-semibold text-pine hover:text-accent-600 transition-colors"
                            >
                              {latest.user.displayName || latest.user.username}
                            </button>
                            <span>
                              {latest.kind === 'comment' ? (latest.isReply ? 'replied' : 'commented') : 'shared'}
                            </span>
                            <span>· {formatAge(latest.at).toLowerCase()}</span>
                            <span>·</span>
                            {isClippedLink ? (
                              <span className="text-ink-muted" title="Shared web link (no RSS feed)">
                                {share.article.feed.title}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handlePreviewFeed(share)}
                                title="Preview feed & delivery cadence"
                                className="hover:text-accent-600 hover:underline underline-offset-2 transition-colors"
                              >
                                {share.article.feed.title}
                              </button>
                            )}
                            {showPreviewCta && (
                              <button
                                type="button"
                                onClick={() => handlePreviewFeed(share)}
                                title="Preview feed & delivery cadence"
                                className="text-pine hover:underline underline-offset-2 transition-colors"
                              >
                                · Preview feed
                              </button>
                            )}
                            {(latest.isPublic || share.shareIsPublic) && <span>· public</span>}
                          </div>

                          <div className={share === lead && share.article.imageUrl ? 'sm:flex sm:items-start sm:justify-between sm:gap-6' : undefined}>
                            <div className="min-w-0 flex-1">
                              <h2 className={`mt-1 font-medium leading-snug text-ink ${share === lead ? 'text-xl lg:text-2xl' : 'text-lg'}`}>
                                <button type="button" onClick={() => openConversation(share)}
                                  className="text-left hover:underline focus-visible:underline underline-offset-4">
                                  {decodeHtmlEntities(share.article.title)}
                                </button>
                              </h2>

                              {latest.kind === 'comment' && latest.quote && (
                                <span className="comment-quote line-clamp-3 mt-2">{latest.quote}</span>
                              )}
                              {latest.text && (
                                <blockquote className="mt-1.5 max-w-[76ch] text-[15px] text-ink-secondary leading-relaxed line-clamp-3">
                                  {renderMentionsAsLinks(latest.text, handleMentionClick)}
                                </blockquote>
                              )}
                            </div>

                            {share === lead && share.article.imageUrl && (
                              <img src={share.article.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer"
                                className="hidden sm:block shrink-0 mt-1.5 w-36 lg:w-44 aspect-video object-cover"
                                onError={event => { event.currentTarget.style.display = 'none'; }} />
                            )}
                          </div>

                          <ConversationStrip share={share} onJoin={() => {
                            const note = share.recentComments?.[0];
                            if (note) navigate(`/article/${share.article.id}?comment=${note.id}`);
                            else openConversation(share);
                          }} />

                          <div className="flex flex-wrap items-center gap-x-2 sm:gap-x-4 gap-y-0.5 mt-2 text-xs text-ink-muted w-full">
                            <a
                              href={share.article.url}
                              onClick={(e) => {
                                e.preventDefault();
                                openExternalLink(share.article.url);
                              }}
                              className="inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1.5 hover:text-ink transition-colors"
                            >
                              <ExternalLink className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
                              <span>Source</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => handleToggleLike(share.article.id, liked)}
                              aria-pressed={liked}
                              className={`inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1.5 hover:text-ink transition-colors ${liked ? 'text-accent-600' : 'text-ink-muted'}`}
                              title={liked ? 'Unlike' : 'Like'}
                            >
                              <Heart className="w-3 h-3 stroke-[1.75]" fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
                              <span>{liked ? 'Liked' : 'Like'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyOurssLink(share)}
                              className="inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1.5 hover:text-ink transition-colors"
                              title={
                                share.shareIsPublic || latest.isPublic
                                  ? 'Copy public ourss link'
                                  : 'Copy ourss link to this item'
                              }
                            >
                              <Link2 className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
                              <span>Copy link</span>
                            </button>
                            {share.article._count.likes > 0 && (
                              <span className="uppercase text-ink-muted">
                                {share.article._count.likes} {share.article._count.likes === 1 ? 'like' : 'likes'}
                              </span>
                            )}
                            {(share.myShareId || !mine) && (
                              <div className="ml-auto flex items-center gap-3 shrink-0">
                                {share.myShareId && (
                                  <button
                                    type="button"
                                    onClick={() => setShowUnshareConfirm(share.myShareId)}
                                    className="inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1 uppercase text-ink-muted hover:text-signal transition-colors"
                                    title="Remove this share"
                                  >
                                    <Trash2 className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
                                    <span>Unshare</span>
                                  </button>
                                )}
                                {!mine && <ReportButton targetType={latest.kind} targetId={latest.id} variant="overflow" />}
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    {index === 0 && visitSummary}
                    </Fragment>
                  );
                })}
              </div>
            )}

            {(currentOffset > 0 || hasMore) && sharedArticleShares.length > 0 && (
              <div className="flex items-stretch border-t border-edge">
                <button
                  onClick={handlePreviousPage}
                  disabled={currentOffset === 0 || loading}
                  className="tool h-12 pl-4 lg:pl-6"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Previous {PAGE_SIZE}
                </button>
                <span className="tool h-12 text-ink-muted">
                  {currentOffset + 1} – {currentOffset + pageShares.length}
                </span>
                <button
                  onClick={handleNextPage}
                  disabled={!hasMore || loading}
                  className="tool h-12"
                >
                  Next {PAGE_SIZE} <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

          </>
        )}
      </div>

      <ShareLinkModal
        isOpen={showShareLinkModal}
        initialUrl={shareUrl ?? undefined}
        onClose={() => setShareUrl(null)}
        onShared={share => {
          setNewArticleId(share.articleId ?? share.article?.id ?? null);
          if (search) navigate('/friends');
          const scroller = tableRef.current?.closest('.app-content');
          if (scroller) scroller.scrollTop = 0;
          setCurrentOffset(0);
          setReloadTick((n) => n + 1);
        }}
      />

      {showUnshareConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div role="dialog" aria-modal="true" aria-label="Remove share" className="bg-canvas border border-edge w-full max-w-md mx-4">
            <div className="px-5 h-12 flex items-center border-b border-edge">
              <span className="kicker text-ink">Remove share</span>
            </div>
            <p className="px-5 py-4 text-ink-secondary">
              This removes your share and its note. The piece stays listed if anyone has commented on it. It can't be undone.
            </p>
            <div className="flex justify-end gap-2 px-5 pb-5">
              <button onClick={() => setShowUnshareConfirm(null)} className="btn btn-quiet">
                Cancel
              </button>
              <button onClick={() => handleUnshare(showUnshareConfirm)} className="btn btn-danger">
                Unshare
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ConversationStrip({ share, onJoin }: { share: SharedArticle; onJoin: () => void }) {
  const count = noteCount(share);
  if (count <= 0) return null;

  const { latest, recentComments = [] } = share;
  const lastAt = share.lastCommentAt ?? recentComments[0]?.createdAt ??
    (latest.kind === 'comment' ? latest.at : null);
  // The main blockquote already carries the latest activity.
  const preview = latest.kind === 'share' ? recentComments[0] :
    recentComments.find(note => note.id !== latest.id && note.user.id !== latest.user.id);
  const participants = share.participants?.length ? share.participants :
    recentComments.length ? [...new Map(recentComments.map(note => [note.user.id, note.user])).values()] :
    latest.kind === 'comment' ? [latest.user] : [];
  const names = participants.slice(0, 2).map(p => p.displayName || p.username).join(', ');

  return (
    <button
      type="button"
      onClick={onJoin}
      className="group clear-both mt-2 block w-full border-l-2 border-pine bg-surface-sunken px-3 py-2 text-left text-[13px] leading-5"
    >
      <span className="flex items-center gap-2">
        {participants.length > 0 && (
          <>
            <span className="flex -space-x-1 shrink-0" aria-hidden="true">
              {participants.slice(0, 2).map(p => p.avatar ? (
                <img key={p.id} src={communityAssetUrl(p.avatar)} alt=""
                  className="w-5 h-5 rounded-full object-cover ring-1 ring-paper avatar-duotone" />
              ) : (
                <span key={p.id} className="w-5 h-5 rounded-full ring-1 ring-paper bg-ink text-paper text-[10px] font-mono grid place-items-center">
                  {(p.displayName || p.username).charAt(0).toUpperCase()}
                </span>
              ))}
            </span>
            <span className="truncate font-medium text-ink">
              {names}{participants.length > 2 && ` +${participants.length - 2}`}
            </span>
          </>
        )}
      </span>
      {preview?.content && (
        <span className="mt-1 line-clamp-2 text-ink-secondary">
          <strong className="font-medium">{preview.user.displayName || preview.user.username}</strong> “{preview.content}”
        </span>
      )}
      <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs">
        <span className="inline-flex items-center gap-1 font-semibold text-pine">
          <MessageSquare className="w-3 h-3" aria-hidden="true" />
          {count} {count === 1 ? 'note' : 'notes'}
        </span>
        {lastAt && <time dateTime={lastAt} className="text-ink-muted">· {formatAge(lastAt).toLowerCase()}</time>}
        <span className="ml-2 text-pine font-semibold group-hover:underline underline-offset-4">Join conversation →</span>
      </span>
    </button>
  );
}
