import ImportFeedsButton from './ImportFeedsButton';
import { useNavigate } from 'react-router-dom';
import { useEffect, useState, useRef } from 'react';
import { ExternalLink, Heart, Share2, X, SlidersHorizontal, Check, ChevronDown, ChevronUp, MessageSquare } from 'lucide-react';
import { useArticlesStore, useAuthStore, useLikedArticlesStore, useFeedsStore, useFoldersStore } from '../store/useStore';
import { articles as articlesApi, social as socialApi } from '../lib/api';
import { trackEvent } from '../lib/analytics';
import { openExternalLink } from '../utils/openExternalLink';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge, stamp } from '../utils/age';
import { isTextInputEvent } from '../utils/isTextInputEvent';
import toast from 'react-hot-toast';
import ArticleSkeleton from './Skeleton';
import SwipeRow from './SwipeRow';
import PagedRows, { PagedRowsHandle } from './PagedRows';

interface FreshTableItem {
  id: string;
  kind: 'share' | 'comment';
  at: string;
  commentCount: number;
  user: { id: string; username: string; displayName: string | null };
  article: { id: string; title: string; feed: { title: string } };
  commentId?: string;
}

const FRESH_SHARE_MS = 7 * 24 * 60 * 60 * 1000;

type Bucket = 'today' | 'recent' | 'fading' | null;

const PAGE_READ_EXPLAINED_KEY = 'ourss-page-read-explained';
const FROM_FRIENDS_COLLAPSED_KEY = 'ourss-from-friends-collapsed';
// Marker for "the list just changed; don't trust the remembered row position"
const RESYNC_SELECTION = -2;

export default function ArticleList({ onLoadOlder, loadingOlder }: {
  onLoadOlder?: () => void;
  loadingOlder?: boolean;
}) {
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token)!;
  const me = useAuthStore((state) => state.user);
  const articles = useArticlesStore((state) => state.articles);
  const updateArticle = useArticlesStore((state) => state.updateArticle);
  const filter = useArticlesStore((state) => state.filter);
  const setFilter = useArticlesStore((state) => state.setFilter);
  const bucket = useArticlesStore((state) => state.bucket);
  const setBucket = useArticlesStore((state) => state.setBucket);
  const loadedAt = useArticlesStore((state) => state.loadedAt);
  const feeds = useFeedsStore((state) => state.feeds);
  const selectedFeedId = useFeedsStore((state) => state.selectedFeedId);
  const selectedFolderId = useFeedsStore((state) => state.selectedFolderId);
  const setSelectedFeedId = useFeedsStore((state) => state.setSelectedFeedId);
  const setSelectedFolderId = useFeedsStore((state) => state.setSelectedFolderId);
  const decrementFeedUnreadCount = useFeedsStore((state) => state.decrementUnreadCount);
  const folders = useFoldersStore((state) => state.folders);
  const decrementFolderUnreadCount = useFoldersStore((state) => state.decrementUnreadCount);
  const { addLikedArticle, removeLikedArticle, isArticleLiked } = useLikedArticlesStore();
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [totalUnreadCount, setTotalUnreadCount] = useState<number | null>(null);
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null);
  const [animatingLikes, setAnimatingLikes] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [freshShares, setFreshShares] = useState<FreshTableItem[]>([]);
  const [fromFriendsCollapsed, setFromFriendsCollapsed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(FROM_FRIENDS_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const unreadSeqRef = useRef(0);
  const inFlightUnreadMutationsRef = useRef(0);
  const lastSelectedIndexRef = useRef(-1);
  const articleOrderRef = useRef('');
  const autoMarkOrderRef = useRef('');
  const autoMarkTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const articleRefs = useRef<(HTMLElement | null)[]>([]);
  const pagerRef = useRef<PagedRowsHandle | null>(null);
  const filterMenuRef = useRef<HTMLDetailsElement | null>(null);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (!filterMenuRef.current?.contains(event.target as Node)) filterMenuRef.current?.removeAttribute('open');
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && filterMenuRef.current?.open) {
        filterMenuRef.current.removeAttribute('open');
        filterMenuRef.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  function toggleFromFriends() {
    setFromFriendsCollapsed((prev) => {
      const next = !prev;
      try {
        sessionStorage.setItem(FROM_FRIENDS_COLLAPSED_KEY, String(next));
      } catch {
        // Ignore storage errors in private mode
      }
      return next;
    });
  }

  function closeFilterMenu() { filterMenuRef.current?.removeAttribute('open'); }


  // Today / Recent / Fading read as a stack of pages; All / Liked stay a flat list.
  const paged = filter === 'unread' && bucket !== null;

  // Brief skeleton so the list doesn't flash empty
  useEffect(() => {
    const timer = setTimeout(() => setIsLoading(false), 300);
    return () => clearTimeout(timer);
  }, []);

  // "On the table" strip: active discussions + recent shares from the last 7 days,
  // prioritizing live conversations so members can spot where people are talking.
  useEffect(() => {
    let cancelled = false;
    socialApi.getConversations(token, { limit: 20, offset: 0 })
      .then((rows: any[]) => {
        if (cancelled || !Array.isArray(rows)) return;
        const cutoff = Date.now() - FRESH_SHARE_MS;
        const fresh: FreshTableItem[] = rows
          .filter((row) => {
            const at = row?.latest?.at;
            if (!at || new Date(at).getTime() <= cutoff) return false;
            const commentCount = Number(row?.commentCount ?? row?.article?._count?.comments ?? 0);
            // Keep active discussions even if you participated; keep shares from others.
            return commentCount > 0 || row?.latest?.user?.id !== me?.id;
          })
          .map((row) => ({
            id: `${row.article.id}-${row.latest.id}`,
            kind: row.latest.kind === 'comment' ? 'comment' as const : 'share' as const,
            at: row.latest.at,
            commentCount: Number(row?.commentCount ?? row?.article?._count?.comments ?? 0),
            user: row.latest.user,
            article: row.article,
            commentId: row.latest.kind === 'comment' ? row.latest.id : undefined,
          }))
          // Bubble active conversations first, preserving recency within each group.
          .sort((a, b) => {
            const aActive = a.commentCount > 0 ? 1 : 0;
            const bActive = b.commentCount > 0 ? 1 : 0;
            if (aActive !== bActive) return bActive - aActive;
            return new Date(b.at).getTime() - new Date(a.at).getTime();
          });
        setFreshShares(fresh.slice(0, 3));
      })
      .catch(() => { /* strip is optional; a failure just hides it */ });
    return () => { cancelled = true; };
  }, [token, me?.id]);

  function refreshUnreadCount() {
    if (inFlightUnreadMutationsRef.current > 0) return;
    const seq = ++unreadSeqRef.current;
    articlesApi.getUnreadCount(token, selectedFeedId || undefined, selectedFolderId || undefined)
      .then(({ count }) => {
        if (seq === unreadSeqRef.current && inFlightUnreadMutationsRef.current === 0) {
          setTotalUnreadCount(count);
        }
      })
      .catch(() => {
        if (seq === unreadSeqRef.current) setTotalUnreadCount(null);
      });
  }

  // True unread count for the current scope (feed, folder, or everything), from the API.
  // Deliberately depends on loadedAt (server reloads) and NOT `articles` so optimistic
  // mark-read mutations never race against a pre-commit unread-count fetch.
  useEffect(() => {
    refreshUnreadCount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, selectedFeedId, selectedFolderId, loadedAt]);

  async function handleMarkRead(articleId: string, isRead: boolean, feedId?: string) {
    if (isRead) return;
    inFlightUnreadMutationsRef.current += 1;
    unreadSeqRef.current += 1;
    updateArticle(articleId, { isRead: true });
    setTotalUnreadCount((n) => (n === null ? n : Math.max(0, n - 1)));
    if (feedId) {
      decrementFeedUnreadCount(feedId);
      const parentFolder = folders.find(f =>
        f.subscriptions?.some(sub => sub.feed?.id === feedId)
      );
      if (parentFolder) {
        decrementFolderUnreadCount(parentFolder.id);
      }
    }
    try {
      await articlesApi.markRead(token, articleId);
    } catch (error) {
      console.error('Failed to mark article as read:', error);
      updateArticle(articleId, { isRead: false });
      setTotalUnreadCount((n) => (n === null ? n : n + 1));
      bumpUnread(feedId, 1);
    } finally {
      inFlightUnreadMutationsRef.current = Math.max(0, inFlightUnreadMutationsRef.current - 1);
      if (inFlightUnreadMutationsRef.current === 0) refreshUnreadCount();
    }
  }

  function bumpUnread(feedId: string | undefined, delta: number) {
    if (!feedId) return;
    // The stores only expose "decrement"; a negative count bumps the number back up.
    decrementFeedUnreadCount(feedId, -delta);
    const parentFolder = folders.find(f => f.subscriptions?.some(sub => sub.feed?.id === feedId));
    if (parentFolder) decrementFolderUnreadCount(parentFolder.id, -delta);
  }

  async function handleMarkUnread(articleId: string, feedId?: string) {
    inFlightUnreadMutationsRef.current += 1;
    unreadSeqRef.current += 1;
    updateArticle(articleId, { isRead: false });
    setTotalUnreadCount((n) => (n === null ? n : n + 1));
    bumpUnread(feedId, 1);
    try {
      await articlesApi.markUnread(token, articleId);
    } catch (error) {
      console.error('Failed to mark article as unread:', error);
      updateArticle(articleId, { isRead: true });
      setTotalUnreadCount((n) => (n === null ? n : Math.max(0, n - 1)));
      bumpUnread(feedId, -1);
      toast.error('Could not mark as unread');
    } finally {
      inFlightUnreadMutationsRef.current = Math.max(0, inFlightUnreadMutationsRef.current - 1);
      if (inFlightUnreadMutationsRef.current === 0) refreshUnreadCount();
    }
  }

  // Swipe left on a touch screen: mark read, with a short window to undo.
  function swipeMarkRead(article: { id: string; isRead: boolean; feed: { id: string } }) {
    if (article.isRead) return;
    handleMarkRead(article.id, article.isRead, article.feed.id);
    toast((t) => (
      <span className="flex items-center gap-3">
        <span>Marked read</span>
        <button
          onClick={() => { toast.dismiss(t.id); handleMarkUnread(article.id, article.feed.id); }}
          className="btn btn-ink min-h-0 py-1 px-2"
        >
          Undo
        </button>
      </span>
    ), { duration: 4000, id: `read-${article.id}` });
  }

  // Swipe right on a read row: back to unread.
  function swipeMarkUnread(article: { id: string; isRead: boolean; feed: { id: string } }) {
    if (!article.isRead) return;
    handleMarkUnread(article.id, article.feed.id);
  }

  // Paged list: you moved on from a page, so what was on it is read now.
  async function markPageRead(indices: number[]) {
    const left = indices
      .map((i) => articles[i])
      .filter((a): a is typeof articles[number] => Boolean(a) && !a.isRead);
    if (left.length === 0) return;
    const ids = left.map((a) => a.id);

    inFlightUnreadMutationsRef.current += 1;
    unreadSeqRef.current += 1;

    // Optimistic: grey the rows and drop the counts now, confirm with one request.
    left.forEach((a) => updateArticle(a.id, { isRead: true }));
    setTotalUnreadCount((n) => (n === null ? n : Math.max(0, n - left.length)));
    const perFeed: Record<string, number> = {};
    left.forEach((a) => { perFeed[a.feed.id] = (perFeed[a.feed.id] || 0) + 1; });
    Object.entries(perFeed).forEach(([feedId, count]) => bumpUnread(feedId, -count));

    try {
      await articlesApi.markReadBatch(token, ids);
    } catch (error) {
      console.error('Failed to mark page as read:', error);
      left.forEach((a) => updateArticle(a.id, { isRead: false }));
      setTotalUnreadCount((n) => (n === null ? n : n + left.length));
      Object.entries(perFeed).forEach(([feedId, count]) => bumpUnread(feedId, count));
      toast.error('Could not mark that page as read');
      return;
    } finally {
      inFlightUnreadMutationsRef.current = Math.max(0, inFlightUnreadMutationsRef.current - 1);
      if (inFlightUnreadMutationsRef.current === 0) refreshUnreadCount();
    }

    // The first time this happens, say why. After that the short version is enough.
    let explain = false;
    try {
      explain = localStorage.getItem(PAGE_READ_EXPLAINED_KEY) !== 'true';
      if (explain) localStorage.setItem(PAGE_READ_EXPLAINED_KEY, 'true');
    } catch {
      // No storage (private mode): skip the explanation rather than repeat it forever.
    }
    const count = left.length === 1 ? 'Marked 1 read' : `Marked ${left.length} read`;
    toast((t) => (
      <span className="flex items-center gap-3">
        <span>{explain ? `${count}. Moving past a page marks it read, so the pile clears as you go.` : count}</span>
        <button
          onClick={() => { toast.dismiss(t.id); undoPageRead(left); }}
          className="btn btn-ink min-h-0 py-1 px-2"
        >
          Undo
        </button>
      </span>
    ), { duration: explain ? 12000 : 5000, id: 'page-read' });
  }

  async function undoPageRead(left: Array<{ id: string; feed: { id: string } }>) {
    inFlightUnreadMutationsRef.current += 1;
    unreadSeqRef.current += 1;
    try {
      await articlesApi.markUnreadBatch(token, left.map((a) => a.id));
      left.forEach((a) => updateArticle(a.id, { isRead: false }));
      setTotalUnreadCount((n) => (n === null ? n : n + left.length));
      const perFeed: Record<string, number> = {};
      left.forEach((a) => { perFeed[a.feed.id] = (perFeed[a.feed.id] || 0) + 1; });
      Object.entries(perFeed).forEach(([feedId, count]) => bumpUnread(feedId, count));
    } catch (error) {
      console.error('Failed to undo:', error);
      toast.error('Could not undo');
    } finally {
      inFlightUnreadMutationsRef.current = Math.max(0, inFlightUnreadMutationsRef.current - 1);
      if (inFlightUnreadMutationsRef.current === 0) refreshUnreadCount();
    }
  }

  // Everything this view can show: the active bucket (when in one) inside the
  // selected feed or folder. Bulk actions only apply to unread buckets.
  const markAllScope = {
    feedId: selectedFeedId || undefined,
    folderId: selectedFeedId ? undefined : selectedFolderId || undefined,
    bucket: filter === 'unread' && bucket ? bucket : undefined,
  };

  async function handleMarkAllRead() {
    const previouslyUnread = articles
      .filter((article) => !article.isRead)
      .map((article) => ({ id: article.id, feed: { id: article.feed.id } }));

    inFlightUnreadMutationsRef.current += 1;
    unreadSeqRef.current += 1;

    try {
      const result = await articlesApi.markAllRead(token, markAllScope);

      const unreadCountByFeed: Record<string, number> = {};
      previouslyUnread.forEach((article) => {
        const feedId = article.feed.id;
        unreadCountByFeed[feedId] = (unreadCountByFeed[feedId] || 0) + 1;
      });

      previouslyUnread.forEach((article) => {
        updateArticle(article.id, { isRead: true });
      });

      setTotalUnreadCount((n) => (n === null ? n : Math.max(0, n - result.markedCount)));

      Object.entries(unreadCountByFeed).forEach(([feedId, count]) => {
        decrementFeedUnreadCount(feedId, count);
        const parentFolder = folders.find(f =>
          f.subscriptions?.some(sub => sub.feed?.id === feedId)
        );
        if (parentFolder) {
          decrementFolderUnreadCount(parentFolder.id, count);
        }
      });

      if (previouslyUnread.length > 0 && result.markedCount > 0 && result.markedCount <= previouslyUnread.length) {
        toast((t) => (
          <span className="flex items-center gap-3">
            <span>Marked {result.markedCount} as read</span>
            <button
              onClick={() => { toast.dismiss(t.id); undoPageRead(previouslyUnread); }}
              className="btn btn-ink min-h-0 py-1 px-2"
            >
              Undo
            </button>
          </span>
        ), { duration: 6000, id: 'mark-all-undo' });
      } else {
        toast.success(`Marked ${result.markedCount} as read`);
      }
    } catch {
      toast.error('Failed to mark articles as read');
    } finally {
      inFlightUnreadMutationsRef.current = Math.max(0, inFlightUnreadMutationsRef.current - 1);
      if (inFlightUnreadMutationsRef.current === 0) refreshUnreadCount();
    }
  }

  // Rail button or shift+A: confirm in a toast, then mark everything in view as read
  function confirmMarkAllRead() {
    if (!paged) return;
    const where = selectedFeedId
      ? feeds.find((f) => f.feed.id === selectedFeedId)?.feed.title || 'this feed'
      : selectedFolderId
        ? folders.find((f) => f.id === selectedFolderId)?.name || 'this folder'
        : 'every feed';
    const when = markAllScope.bucket
      ? { today: 'Today', recent: 'Recent', fading: 'Fading' }[markAllScope.bucket]
      : null;
    const scope = when ? `${when} in ${where}` : where;
    toast((t) => (
      <span className="flex items-center gap-3">
        <span>Mark all in {scope} as read?</span>
        <button
          onClick={() => { toast.dismiss(t.id); handleMarkAllRead(); }}
          className="btn btn-ink min-h-0 py-1 px-2"
        >
          Yes
        </button>
        <button onClick={() => toast.dismiss(t.id)} className="btn btn-quiet min-h-0 py-1 px-2">
          No
        </button>
      </span>
    ), { duration: 8000, id: 'mark-all-confirm' });
  }

  // Remember which control holds focus only because it was clicked, so the
  // list keys below can tell it apart from one the reader tabbed to.
  const clickedControlRef = useRef<Element | null>(null);
  useEffect(() => {
    function rememberClicked(e: PointerEvent) {
      clickedControlRef.current = e.target instanceof Element ? e.target.closest('button, summary, a') : null;
    }
    function forgetOnFocusMove(e: FocusEvent) {
      if (e.target !== clickedControlRef.current) clickedControlRef.current = null;
    }
    window.addEventListener('pointerdown', rememberClicked, true);
    window.addEventListener('focusin', forgetOnFocusMove);
    return () => {
      window.removeEventListener('pointerdown', rememberClicked, true);
      window.removeEventListener('focusin', forgetOnFocusMove);
    };
  }, []);

  // Keyboard navigation
  useEffect(() => {
    function handleKeyPress(e: KeyboardEvent) {
      if (isTextInputEvent(e)) return;
      if (e.target instanceof Element) {
        // Typing in a field never drives the list.
        if (e.target.closest('input, textarea, select, rich-input, [contenteditable]')) return;
        // A control reached with Tab keeps Enter and Space for itself. One that
        // only holds focus because it was clicked (a tab like Fading) does not,
        // so every list key keeps working after a click.
        const control = e.target.closest('button, summary, a');
        if ((e.key === 'Enter' || e.key === ' ') && control && control !== clickedControlRef.current) return;
      }

      if (e.shiftKey && e.key === 'A') {
        e.preventDefault();
        confirmMarkAllRead();
        return;
      }

      // Paged list: space / page keys turn the page
      if (paged && (e.key === ' ' || e.key === 'PageDown' || e.key === 'PageUp')) {
        e.preventDefault();
        if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) pagerRef.current?.prev();
        else pagerRef.current?.next();
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'j':
        case 'arrowdown':
          e.preventDefault();
          setSelectedIndex(prev => {
            const newIndex = Math.min(prev + 1, articles.length - 1);
            if (newIndex < articles.length) {
              setSelectedArticleId(articles[newIndex].id);
            }
            return newIndex;
          });
          break;
        case 'k':
        case 'arrowup':
          e.preventDefault();
          setSelectedIndex(prev => {
            const newIndex = Math.max(prev - 1, 0);
            if (newIndex >= 0 && newIndex < articles.length) {
              setSelectedArticleId(articles[newIndex].id);
            }
            return newIndex;
          });
          break;
        case 'enter':
          e.preventDefault();
          if (selectedIndex >= 0 && selectedIndex < articles.length) {
            const article = articles[selectedIndex];
            handleMarkRead(article.id, article.isRead, article.feed.id);
            navigate(`/article/${article.id}`);
          }
          break;
        case 'escape':
          e.preventDefault();
          setSelectedIndex(-1);
          setSelectedArticleId(null);
          break;
        case 'l':
          e.preventDefault();
          if (selectedIndex >= 0 && selectedIndex < articles.length) {
            const article = articles[selectedIndex];
            handleToggleLike(article.id, isArticleLiked(article.id));
          }
          break;
        case 'm':
          e.preventDefault();
          if (selectedIndex >= 0 && selectedIndex < articles.length) {
            const article = articles[selectedIndex];
            if (!article.isRead) {
              handleMarkRead(article.id, false, article.feed.id);
              toast.success('Marked as read');
            }
          }
          break;
      }
    }

    window.addEventListener('keydown', handleKeyPress);
    return () => {
      window.removeEventListener('keydown', handleKeyPress);
      if (autoMarkTimeoutRef.current) {
        clearTimeout(autoMarkTimeoutRef.current);
      }
    };
  }, [articles, selectedIndex, navigate, token, updateArticle, isArticleLiked, selectedFeedId, selectedFolderId, feeds, paged, bucket]);

  // Keep selection stable when the article set changes
  useEffect(() => {
    const prevLength = articleRefs.current.length;
    const newLength = articles.length;
    // Same ids in the same order = nothing moved (a row was only marked read, liked, etc.)
    const order = articles.map((a) => a.id).join(',');
    const listChanged = order !== articleOrderRef.current;
    articleOrderRef.current = order;

    if (prevLength !== newLength && Math.abs(prevLength - newLength) > 1) {
      setSelectedIndex(-1);
      setSelectedArticleId(null);
      lastSelectedIndexRef.current = -1;
      if (autoMarkTimeoutRef.current) {
        clearTimeout(autoMarkTimeoutRef.current);
        autoMarkTimeoutRef.current = null;
      }
    } else if (selectedArticleId) {
      const newIndex = articles.findIndex(a => a.id === selectedArticleId);
      if (newIndex !== -1) {
        setSelectedIndex(newIndex);
      }
      // A reload dropped the selected article from the list: nothing is selected any more.
      if (listChanged && newIndex === -1) {
        setSelectedIndex(-1);
        setSelectedArticleId(null);
      }
    }

    if (articleRefs.current.length !== articles.length) {
      articleRefs.current.length = articles.length;
    }
  }, [articles, selectedArticleId]);

  // Scroll the selected row into view (flat list; the paged list turns to the row's page itself)
  useEffect(() => {
    if (paged) return;
    if (selectedIndex >= 0 && selectedIndex < articleRefs.current.length) {
      const articleElement = articleRefs.current[selectedIndex];
      if (articleElement) {
        articleElement.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }, [selectedIndex, paged]);

  // Auto-mark the row you moved off as read after a short pause
  useEffect(() => {
    if (autoMarkTimeoutRef.current) {
      clearTimeout(autoMarkTimeoutRef.current);
    }

    // A reload can add or drop rows, so positions shift under the selection. That is not
    // "moving off a row": mark nothing, and pick the position back up once it has settled.
    const order = articles.map((a) => a.id).join(',');
    if (order !== autoMarkOrderRef.current) {
      autoMarkOrderRef.current = order;
      lastSelectedIndexRef.current = RESYNC_SELECTION;
      return;
    }
    if (lastSelectedIndexRef.current === RESYNC_SELECTION) {
      lastSelectedIndexRef.current = selectedIndex;
      return;
    }

    if (lastSelectedIndexRef.current >= 0 &&
        lastSelectedIndexRef.current !== selectedIndex &&
        lastSelectedIndexRef.current < articles.length) {

      const previousArticle = articles[lastSelectedIndexRef.current];

      if (previousArticle && !previousArticle.isRead) {
        autoMarkTimeoutRef.current = setTimeout(() => {
          handleMarkRead(previousArticle.id, false, previousArticle.feed.id);
        }, 500);
      }
    }

    lastSelectedIndexRef.current = selectedIndex;
  }, [selectedIndex, articles]);

  async function handleToggleLike(articleId: string, isLiked: boolean) {
    try {
      if (!isLiked) {
        setAnimatingLikes(prev => new Set(prev).add(articleId));
        setTimeout(() => {
          setAnimatingLikes(prev => {
            const next = new Set(prev);
            next.delete(articleId);
            return next;
          });
        }, 400);
      }

      if (isLiked) {
        await articlesApi.unlike(token, articleId);
        removeLikedArticle(articleId);
      } else {
        await articlesApi.like(token, articleId);
        addLikedArticle(articleId);
        trackEvent('article_like');
      }
      updateArticle(articleId, { isLiked: !isLiked });
    } catch (error) {
      console.error('Error toggling like:', error);
      toast.error('Failed to update article');
    }
  }

  // Tab rail. Today / Recent / Fading are the primary way through the fresh
  // window. All includes older articles.
  function selectBucket(next: Bucket) {
    setFilter('unread');
    setBucket(next);
  }

  const primaryTabs: Array<{ key: Bucket; label: string; hint: string }> = [
    { key: 'today', label: 'Today', hint: 'Unread from the last 24 hours' },
    { key: 'recent', label: 'Recent', hint: 'Unread from one to two days ago' },
    { key: 'fading', label: 'Fading', hint: 'Unread articles received 2–7 days ago. Find older articles in All or search.' },
  ];
  const isAll = filter === 'all';
  const isLiked = filter === 'liked';

  const contextFeed = selectedFeedId ? feeds.find((f) => f.feed.id === selectedFeedId) : null;
  const contextFolder = selectedFolderId ? folders.find((f) => f.id === selectedFolderId) : null;
  const contextLabel = contextFeed
    ? (contextFeed.title || contextFeed.feed.title)
    : contextFolder
      ? contextFolder.name
      : null;

  function clearContext() {
    setSelectedFeedId(null);
    setSelectedFolderId(null);
  }

  const emptyLine = isLiked
    ? 'Nothing liked yet. Tap Like on an article to keep it here.'
    : bucket === 'today'
      ? 'Nothing new today. Try Recent.'
      : bucket === 'recent'
        ? 'Nothing from the last few days.'
        : bucket === 'fading'
          ? 'Nothing is fading out right now.'
          : 'No articles here.';

  // One list row, shared by the flat and paged lists
  function renderRow(article: typeof articles[number], index: number) {
    const selected = index === selectedIndex;
    const liked = isArticleLiked(article.id);
    return (
      <SwipeRow
        key={article.id}
        leftLabel={article.isRead ? undefined : 'Mark read'}
        rightLabel={article.isRead ? 'Mark unread' : undefined}
        onSwipeLeft={() => swipeMarkRead(article)}
        onSwipeRight={() => swipeMarkUnread(article)}
        onClick={() => {
          handleMarkRead(article.id, article.isRead, article.feed.id);
          navigate(`/article/${article.id}`);
        }}
      >
      <article
        ref={(el) => { articleRefs.current[index] = el; }}
        className={`grid grid-cols-[3.5rem_1fr] lg:grid-cols-[4.5rem_1fr] border-b border-edge-subtle cursor-pointer bg-canvas ${
          selected ? 'bg-surface-sunken border-l-2 border-l-accent' : 'hover:bg-surface-sunken border-l-2 border-l-transparent'
        }`}
        style={{ scrollMarginTop: '3rem' }}
      >
        {/* Stamp column */}
        <div className="flex items-start justify-between gap-1 pl-2 lg:pl-3 pr-2 py-3 border-r border-edge-subtle">
          <span className={`stamp ${article.isRead ? 'text-ink-faint' : ''}`}>{stamp(index)}</span>
          {!article.isRead && <span className="dot mt-[5px]" aria-label="unread" />}
        </div>

        {/* Row body: text column plus an optional thumbnail on the right */}
        <div className="min-w-0 pl-3 lg:pl-4 pr-3 lg:pr-4 py-2.5 flex items-start gap-3 lg:gap-4">
        <div className="min-w-0 flex-1 max-w-list">
          <div className="kicker">
            {article.feed.title}
            {article.publishedAt && <> · {formatAge(article.publishedAt)}</>}
          </div>
          <h2 className={`font-sans text-[18px] font-semibold leading-snug tracking-normal ${
            article.isRead ? 'text-ink-muted' : 'text-ink'
          } line-clamp-2`}>
            {decodeHtmlEntities(article.title)}
          </h2>

          {article.excerpt && (
            <p className={`mt-1 text-[14px] leading-relaxed line-clamp-2 ${
              article.isRead ? 'text-ink-faint' : 'text-ink-secondary'
            }`}>
              {decodeHtmlEntities(article.excerpt)}
            </p>
          )}

          <div className="mt-1.5">
            <div className="flex flex-wrap items-center gap-x-2.5 min-[430px]:gap-x-4 gap-y-0.5 kicker text-[10px] min-[430px]:text-[11px] tracking-[0.04em] min-[430px]:tracking-[0.08em] uppercase">
              <a
                href={article.url}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  openExternalLink(article.url);
                }}
                className="inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1 min-[430px]:gap-1.5 uppercase text-ink-secondary hover:text-ink transition-colors whitespace-nowrap"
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
                className={`inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1 min-[430px]:gap-1.5 uppercase hover:text-ink transition-colors whitespace-nowrap ${liked ? 'text-accent-600' : 'text-ink-secondary'}`}
                title={liked ? 'Unlike' : 'Like'}
                aria-label={liked ? 'Unlike article' : 'Like article'}
              >
                <Heart
                  className={`w-3 h-3 stroke-[1.75] ${animatingLikes.has(article.id) ? 'animate-like-bounce' : ''}`}
                  fill={liked ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
                <span>{liked ? 'Liked' : 'Like'}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/article/${article.id}?share=1`);
                }}
                className="inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1 min-[430px]:gap-1.5 uppercase text-ink-secondary hover:text-ink transition-colors whitespace-nowrap"
                aria-label="Share article"
              >
                <Share2 className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
                <span>Share</span>
              </button>
              {article._count.comments > 0 && (
                <span className="uppercase text-ink-muted whitespace-nowrap">
                  {article._count.comments} {article._count.comments === 1 ? 'comment' : 'comments'}
                </span>
              )}
              {article._count.shares > 0 && (
                <span className="uppercase text-ink-muted whitespace-nowrap">
                  {article._count.shares} {article._count.shares === 1 ? 'share' : 'shares'}
                </span>
              )}
              {article._count.likes > 0 && (
                <span className="uppercase text-ink-muted whitespace-nowrap">
                  {article._count.likes} {article._count.likes === 1 ? 'like' : 'likes'}
                </span>
              )}
            </div>
          </div>
        </div>
        {article.imageUrl && (
          <img
            src={article.imageUrl}
            alt=""
            loading="lazy"
            draggable={false}
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
            className={`shrink-0 w-16 h-16 lg:w-24 lg:h-[4.5rem] object-cover border border-edge-subtle pointer-events-none select-none mt-0.5 ${
              article.isRead ? 'opacity-50' : ''
            }`}
          />
        )}
        </div>
      </article>
      </SwipeRow>
    );
  }

  const bucketLabel = bucket ? { today: 'Today', recent: 'Recent', fading: 'Fading' }[bucket] : '';
  const nextBucket: Bucket = bucket === 'today' ? 'recent' : bucket === 'recent' ? 'fading' : null;
  const nextBucketLabel = nextBucket ? { recent: 'Recent', fading: 'Fading' }[nextBucket] : null;

  // The page after the last one: leaving the last real page lands here, which marks it read.
  function renderEndPage() {
    return (
      <div className="h-full flex flex-col justify-center pl-4 lg:pl-6 pr-4 max-w-list">
        <div className="kicker mb-1">End of {bucketLabel}</div>
        <p className="text-ink-secondary">
          That's everything in {bucketLabel}{contextLabel ? ` for ${contextLabel}` : ''}.
        </p>
        <div className="mt-4 flex items-center gap-2">
          {nextBucket && (
            <button onClick={() => selectBucket(nextBucket)} className="btn btn-ink min-h-0 py-1.5 px-3">
              {nextBucketLabel} →
            </button>
          )}
          <button onClick={() => pagerRef.current?.goTo(0)} className="btn btn-quiet min-h-0 py-1.5 px-3">
            Back to top
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={paged ? 'flex-1 min-h-0 flex flex-col bg-canvas page-transition' : 'min-h-full bg-canvas page-transition'}>
      {/* Rail */}
      <div className={paged ? 'shrink-0 bg-canvas' : 'sticky top-0 z-10 bg-canvas'}>
        {contextLabel && (
          <div className="reader-context flex items-center gap-2 pl-4 lg:pl-6 pr-2 h-8 border-b border-edge-subtle">
            <span className="kicker">{contextFeed ? 'Feed' : 'Folder'}</span>
            <span className="text-sm font-semibold text-ink truncate">{contextLabel}</span>
            <button onClick={clearContext} className="reader-clear-context p-1 text-ink-muted hover:text-ink" title="Show all feeds" aria-label="Show all feeds">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        <div className="rail reader-toolbar" aria-label="Article filters">
          {!isLiked && primaryTabs.map((tab) => (
            <button
              key={tab.label}
              type="button"
              onClick={() => selectBucket(tab.key)}
              title={tab.hint}
              aria-pressed={paged && bucket === tab.key}
              className={`rail-tab reader-primary-tab ${paged && bucket === tab.key ? 'is-active' : ''}`}
            >
              {tab.label}
            </button>
          ))}
          {isLiked && <span className="rail-tab is-active reader-primary-tab">Liked</span>}
          <span className="rail-spacer" />
          {totalUnreadCount !== null && !isLiked && (
            <button
              type="button"
              onClick={() => selectBucket(bucket || 'today')}
              aria-pressed={paged}
              className={`kicker uppercase reader-unread-count self-center px-2.5 py-1 mx-1 whitespace-nowrap transition-colors ${
                paged
                  ? 'text-ink font-semibold border-b-2 border-ink'
                  : 'text-ink-muted hover:text-ink hover:bg-surface-sunken'
              }`}
              title="Unread in this view's feeds"
            >
              {totalUnreadCount.toLocaleString()} unread
            </button>
          )}
          {!isLiked && (
            <button
              type="button"
              onClick={() => { setFilter('all'); setBucket(null); }}
              aria-pressed={isAll}
              className={`reader-secondary-control self-center px-2.5 py-1 kicker uppercase transition-colors whitespace-nowrap ${
                isAll
                  ? 'bg-ink text-paper dark:bg-[#E8E6DF] dark:text-[#111215] font-semibold'
                  : 'text-ink-muted hover:text-ink hover:bg-surface-sunken'
              } ${!paged ? 'mr-2 lg:mr-4' : ''}`}
            >
              All
            </button>
          )}
          {paged && (
            <>
              <span className="reader-secondary-control self-center h-3.5 w-px bg-edge-subtle mx-1.5" aria-hidden="true" />
              <button
                type="button"
                onClick={confirmMarkAllRead}
                className="reader-secondary-control self-center inline-flex items-center gap-1.5 px-2.5 py-1.5 mr-2 lg:mr-4 kicker text-ink-muted hover:text-ink hover:bg-surface-sunken transition-colors whitespace-nowrap"
                title="Mark everything in this view as read (Shift+A)"
              >
                <Check className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
                <span>Mark all read</span>
              </button>
            </>
          )}
          {totalUnreadCount !== null && !isLiked && (
            <span className="hidden min-[380px]:inline-flex lg:hidden items-center self-center kicker text-ink-muted px-2 whitespace-nowrap">
              {totalUnreadCount.toLocaleString()} unread
            </span>
          )}
          <details ref={filterMenuRef} className="reader-filter-menu">
            <summary aria-label="More article filters and actions">
              <SlidersHorizontal size={18} aria-hidden="true" />
              <span>{isAll ? 'All' : isLiked ? 'Liked' : 'Filter'}</span>
            </summary>
            <div className="reader-filter-options">
              {([
                { value: 'all', label: 'All articles' },
                { value: 'liked', label: 'Liked articles' },
              ] as const).map(option => (
                <button key={option.value} aria-pressed={filter === option.value}
                  onClick={() => { setFilter(option.value); setBucket(null); closeFilterMenu(); }}>
                  <span>{option.label}</span>
                  {filter === option.value && <Check size={17} aria-hidden="true" />}
                </button>
              ))}
              {paged && <button className="reader-mark-all" onClick={() => { closeFilterMenu(); confirmMarkAllRead(); }}>
                Mark this view as read
              </button>}
            </div>
          </details>
        </div>
      </div>

      {paged && bucket === 'fading' && (
        <div className="shrink-0 flex items-center pl-4 lg:pl-6 pr-4 h-8 border-b border-edge-subtle">
          <span className="text-xs text-ink-secondary">
            Received 2–7 days ago · Older articles stay in{' '}
            <button className="font-semibold underline underline-offset-2" onClick={() => { setFilter('all'); setBucket(null); }}>All</button>
          </span>
        </div>
      )}

      {/* On the table: active discussions & recent shares from the community */}
      {freshShares.length > 0 && !isLiked && (
        <div className="from-friends-strip border-b border-edge shrink-0 bg-canvas lg:flex lg:items-stretch">
          <div className={`flex items-center justify-between px-4 lg:pl-6 lg:pr-3 ${fromFriendsCollapsed ? 'w-full' : 'border-b lg:border-b-0 lg:border-r border-edge-subtle lg:flex-col lg:items-start lg:justify-center lg:gap-0.5'}`}>
            <button
              type="button"
              onClick={toggleFromFriends}
              aria-expanded={!fromFriendsCollapsed}
              className="inline-flex items-center gap-1.5 kicker whitespace-nowrap min-h-11 lg:min-h-0 text-ink hover:text-pine"
              title={fromFriendsCollapsed ? 'Show Table activity' : 'Collapse Table activity'}
            >
              On the table
              {fromFriendsCollapsed
                ? <ChevronDown className="w-3 h-3" aria-hidden="true" />
                : <ChevronUp className="w-3 h-3" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={() => navigate('/friends')}
              className="text-xs text-ink-muted hover:text-ink whitespace-nowrap min-h-11 lg:min-h-0 lg:py-0.5"
            >
              Open Table →
            </button>
          </div>
          {!fromFriendsCollapsed && (
            <div className="grid grid-cols-1 lg:grid-cols-none lg:grid-flow-col lg:auto-cols-fr flex-1 min-w-0 divide-y lg:divide-y-0 lg:divide-x divide-edge-subtle">
              {freshShares.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    navigate(
                      item.commentId
                        ? `/article/${item.article.id}?comment=${item.commentId}`
                        : `/article/${item.article.id}`
                    )
                  }
                  className="w-full text-left px-4 lg:px-3 py-2 max-sm:flex max-sm:items-center max-sm:gap-2 max-sm:min-h-11 hover:bg-surface-sunken transition-colors min-w-0"
                >
                  <div className={`kicker flex items-center gap-1.5 min-w-0 ${item.commentCount > 0 ? 'max-sm:shrink-0' : 'max-sm:sr-only'}`}>
                    {item.commentCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-pine font-semibold shrink-0">
                        <MessageSquare className="w-3 h-3 stroke-[2]" aria-hidden="true" />
                        {item.commentCount} {item.commentCount === 1 ? 'note' : 'notes'}
                      </span>
                    )}
                    <span className="truncate max-sm:sr-only">
                      {item.user.displayName || item.user.username} {item.kind === 'comment' ? 'noted' : 'shared'} · {formatAge(item.at)}
                    </span>
                  </div>
                  <div className="text-[13.5px] font-semibold text-ink leading-snug line-clamp-1 mt-0.5">
                    {decodeHtmlEntities(item.article.title)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Rows */}
      {isLoading && articles.length === 0 ? (
        <ArticleSkeleton count={6} />
      ) : articles.length === 0 ? (
        <div className="pl-4 lg:pl-6 pr-4 py-10 max-w-list">
          <div className="kicker mb-1">{feeds.length === 0 && !isLiked ? 'No feeds yet' : 'Empty'}</div>
          {feeds.length === 0 && !isLiked ? (
            <>
              <p className="text-ink-secondary">
                Coming from another reader? Export your subscriptions there as an OPML file and bring them all over at once.
                Or add a site with <span className="font-semibold text-ink">Add feed</span>, or start from a pack other readers put together.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <ImportFeedsButton className="btn btn-ink min-h-0 py-1.5 px-3" />
                <button onClick={() => navigate('/discover')} className="btn btn-paper min-h-0 py-1.5 px-3">
                  Browse starter packs →
                </button>
              </div>
            </>
          ) : (
            <p className="text-ink-secondary">{emptyLine}</p>
          )}
        </div>
      ) : paged ? (
        <PagedRows
          items={articles}
          renderItem={renderRow}
          renderEnd={renderEndPage}
          selectedIndex={selectedIndex}
          onLeavePage={markPageRead}
          controller={pagerRef}
        />
      ) : (
        <div>
          {articles.map((article, index) => renderRow(article, index))}
          {isAll && onLoadOlder && (
            <div className="flex justify-center py-5">
              <button className="btn btn-paper min-h-11 px-4" disabled={loadingOlder} onClick={onLoadOlder}>
                {loadingOlder ? 'Loading…' : 'Load older articles'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
