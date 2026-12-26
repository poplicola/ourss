import { digestsAvailable, isNativeApp } from '../lib/community';
import DownloadedArticles from './DownloadedArticles';
import OfflineStatus from '../components/OfflineStatus';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Routes, Route, useLocation, Navigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import ArticleList from '../components/ArticleList';
import ArticleReader from '../components/ArticleReader';
import SharedArticles from '../components/SharedArticles';
import UserProfile from '../components/UserProfile';
import AccountSettings from '../components/AccountSettings';
import CommandModal from '../components/CommandModal';
import DigestList from '../components/DigestList';
import DigestReader from '../components/DigestReader';
import UserMenu from '../components/UserMenu';
import Users from './Users';
import DiscoverFeeds from './DiscoverFeeds';
import SharedLenses from './SharedLenses';
import LensView from './LensView';
import Export from './Export';
import AdminPanel from './AdminPanel';
import CollaborativePosts from './CollaborativePosts';
import CollaborativePostDetail from './CollaborativePostDetail';
import MobileHeader from '../components/MobileHeader';
import MobileBottomNav from '../components/MobileBottomNav';
import MobileFeedDrawer from '../components/MobileFeedDrawer';
import WelcomeTour from '../components/WelcomeTour';
import NativePush from '../components/NativePush';
import { DemoBanner } from '../components/DemoGate';
import AnnouncementDisplay from '../components/AnnouncementDisplay';
import ShortcutsModal from '../components/ShortcutsModal';
import KeyboardHints from '../components/KeyboardHints';
import RichSearchBar from '../components/RichSearchBar';
import FeedPreviewDrawer from '../components/FeedPreviewDrawer';
import ExternalArticleDrawer from '../components/ExternalArticleDrawer';
import { feeds as feedsApi, articles as articlesApi, lenses as lensesApi } from '../lib/api';
import {
  useAuthStore,
  useFeedsStore,
  useArticlesStore,
  useLikedArticlesStore,
  useLensesStore,
  useFeedPreviewStore,
  useExternalArticleStore,
} from '../store/useStore';
import { isTextInputEvent } from '../utils/isTextInputEvent';
import toast from 'react-hot-toast';

// Mono breadcrumb for the desktop top bar
function sectionLabel(pathname: string): string {
  if (pathname.startsWith('/read') || pathname.startsWith('/article/')) return 'READ';
  // Conversations, People and Posts are all tabs of the Table.
  if (pathname.startsWith('/friends') || pathname.startsWith('/users') || pathname.startsWith('/user/') || pathname.startsWith('/collaborate')) return 'TABLE';
  if (pathname.startsWith('/digest')) return 'DIGEST';
  if (pathname.startsWith('/lenses/')) return 'LENSES';
  if (pathname.startsWith('/lens/')) return 'LENS';
  if (pathname.startsWith('/settings')) return 'SETTINGS';
  if (pathname.startsWith('/discover')) return 'DISCOVER';
  if (pathname.startsWith('/export')) return 'EXPORT';
  if (pathname.startsWith('/admin')) return 'ADMIN';
  return '';
}

export default function Dashboard() {
  const location = useLocation();
  const token = useAuthStore((state) => state.token)!;
  const user = useAuthStore((state) => state.user);
  const previewOpen = useFeedPreviewStore((state) => Boolean(state.previewUrl));
  const externalArticleOpen = useExternalArticleStore((state) => Boolean(state.article));
  const setFeeds = useFeedsStore((state) => state.setFeeds);
  const setArticles = useArticlesStore((state) => state.setArticles);
  const setCurrentContext = useArticlesStore((state) => state.setCurrentContext);
  const setLoadedAt = useArticlesStore((state) => state.setLoadedAt);
  const selectedFeedId = useFeedsStore((state) => state.selectedFeedId);
  const selectedFolderId = useFeedsStore((state) => state.selectedFolderId);
  const filter = useArticlesStore((state) => state.filter);
  const bucket = useArticlesStore((state) => state.bucket);
  const searchQuery = useArticlesStore((state) => state.searchQuery);
  const { addLikedArticle } = useLikedArticlesStore();
  const setLenses = useLensesStore((state) => state.setLenses);
  const [loading, setLoading] = useState(true);
  const [showCommandModal, setShowCommandModal] = useState(false);
  const [showMobileDrawer, setShowMobileDrawer] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const lastViewRef = useRef('');
  const loadSeqRef = useRef(0);
  const returnReloadAtRef = useRef(0);

  // Load feeds on mount
  useEffect(() => {
    async function loadFeeds() {
      try {
        const feedsData = await feedsApi.getAll(token);
        setFeeds(feedsData);
      } catch {
        if (navigator.onLine) toast.error('Failed to load feeds');
      } finally {
        setLoading(false);
      }
    }

    loadFeeds();
  }, [token, setFeeds]);

  // Load saved lenses and shared community reading tables on mount
  useEffect(() => {
    let cancelled = false;
    lensesApi
      .getAll(token)
      .then((data) => {
        if (!cancelled) setLenses(data.mine, data.community);
      })
      .catch(() => {
        // Lenses are optional if offline
      });
    return () => {
      cancelled = true;
    };
  }, [token, setLenses]);

  // A manual refresh from the sidebar or drawer asks the list to reload
  useEffect(() => {
    const bump = () => setReloadTick((n) => n + 1);
    window.addEventListener('feeds-refreshed', bump);
    return () => window.removeEventListener('feeds-refreshed', bump);
  }, []);

  // Coming back to the tab after a while: reload the list and the unread counts.
  // Only on the list itself, so nothing shifts under someone mid-article.
  useEffect(() => {
    const STALE_MS = 5 * 60 * 1000;
    async function reloadIfStale() {
      if (document.visibilityState !== 'visible' || window.location.pathname !== '/read') return;
      const loadedAt = useArticlesStore.getState().loadedAt;
      if (loadedAt === null || Date.now() - loadedAt < STALE_MS) return;
      // The browser fires both visibilitychange and focus on return; act on the first only.
      if (Date.now() - returnReloadAtRef.current < 10000) return;
      returnReloadAtRef.current = Date.now();
      try {
        setFeeds(await feedsApi.getAll(token));
      } catch {
        // The list reload below reports its own failure; the counts can wait.
      }
      setReloadTick((n) => n + 1);
    }
    document.addEventListener('visibilitychange', reloadIfStale);
    window.addEventListener('focus', reloadIfStale);
    return () => {
      document.removeEventListener('visibilitychange', reloadIfStale);
      window.removeEventListener('focus', reloadIfStale);
    };
  }, [token, setFeeds]);

  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadArticles = useCallback(async (offset = 0) => {
    const seq = ++loadSeqRef.current;
    try {
      // Switching views clears the list first; a reload of the same view swaps it in place.
      const view = [selectedFeedId, selectedFolderId, filter, bucket, searchQuery].join('|');
      if (view !== lastViewRef.current) setArticles([]);
      lastViewRef.current = view;

      setLoadingOlder(offset > 0);
      if (!offset) setNextOffset(null);
      const params: NonNullable<Parameters<typeof articlesApi.getAll>[1]> = { limit: 100, offset };

      if (selectedFeedId) {
        params.feedId = selectedFeedId;
      }

      if (selectedFolderId) {
        params.folderId = selectedFolderId;
      }

      if (filter === 'unread') {
        params.unread = true;
      } else if (filter === 'liked') {
        params.liked = true;
      } else if (filter === 'all') {
        params.archive = 'all';
      }

      if (bucket && filter === 'unread') {
        params.bucket = bucket;
      }

      if (searchQuery) {
        params.search = searchQuery;
      }

      const { articles: newArticles, hasMore } = await articlesApi.getAll(token, params);
      // A newer load started while this one was in flight (the view changed): drop this result.
      if (seq !== loadSeqRef.current) return;

      const existing = offset ? useArticlesStore.getState().articles : [];
      const seen = new Set(existing.map(article => article.id));
      setArticles([...existing, ...newArticles.filter(article => !seen.has(article.id))]);
      setNextOffset(filter === 'all' && hasMore && newArticles.length ? offset + newArticles.length : null);
      setLoadedAt(Date.now());
      setCurrentContext('articles');

      newArticles.forEach(article => {
        if (article.isLiked) {
          addLikedArticle(article.id);
        }
      });
    } catch {
      if (seq === loadSeqRef.current) toast.error('Failed to load articles');
    } finally {
      if (seq === loadSeqRef.current) setLoadingOlder(false);
    }
  }, [token, selectedFeedId, selectedFolderId, filter, bucket, searchQuery, setArticles, setLoadedAt, setCurrentContext, addLikedArticle]);

  useEffect(() => {
    if (!loading && location.pathname === '/read') void loadArticles();
    return () => { loadSeqRef.current += 1; };
  }, [loading, location.pathname, loadArticles, reloadTick]);

  // Global keyboard shortcuts
  useEffect(() => {
    function focusSwitchboard() {
      if (window.innerWidth >= 1024) {
        const discoverInput = document.getElementById('discover-rich-input') as HTMLElement | null;
        if (discoverInput) {
          discoverInput.focus();
          return;
        }
        const topbarInput = document.querySelector(
          'rich-input[data-rich-switchboard="topbar"]'
        ) as HTMLElement | null;
        if (topbarInput) {
          topbarInput.focus();
          return;
        }
      }
      setShowCommandModal(true);
    }

    function handleKeyDown(e: KeyboardEvent) {
      // Cmd+K / Ctrl+K always focuses Switchboard (or opens mobile modal)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (showCommandModal) {
          setShowCommandModal(false);
        } else {
          focusSwitchboard();
        }
        return;
      }

      if (isTextInputEvent(e) || showCommandModal || showShortcutsModal) {
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        focusSwitchboard();
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setShowShortcutsModal(true);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showCommandModal, showShortcutsModal]);

  const isReadList = location.pathname === '/read';
  const isDiscoverRoute = location.pathname.startsWith('/discover');

  return (
    <div className="app-shell flex h-dvh bg-canvas">
      <Sidebar />

      <MobileHeader onSearch={() => setShowCommandModal(true)} onMenuClick={() => setShowMobileDrawer(true)} />

      <MobileFeedDrawer
        isOpen={showMobileDrawer}
        onClose={() => setShowMobileDrawer(false)}
      />

      {/* Main column */}
      <div className="app-content flex-1 min-w-0 flex flex-col overflow-y-auto bg-canvas">
        {/* Desktop top bar: section kicker on the left, live <rich-input> search in the center (hidden on /discover to avoid duplicate bars), account on the right */}
        <div className="hidden lg:flex shrink-0 items-center justify-between gap-4 h-12 pl-6 pr-3 border-b border-edge bg-canvas relative z-30">
          <span className="kicker shrink-0 min-w-[5rem]">{sectionLabel(location.pathname)}</span>
          {!isDiscoverRoute && (
            <RichSearchBar variant="topbar" className="flex-1 max-w-xl" />
          )}
          <UserMenu />
        </div>

        <OfflineStatus />
        <DemoBanner />
        <Routes>
          <Route path="/downloads" element={<DownloadedArticles />} />
          <Route path="/" element={<Navigate to="/read" replace />} />
          <Route path="/read" element={
            <ArticleList
              onLoadOlder={nextOffset === null ? undefined : () => loadArticles(nextOffset)}
              loadingOlder={loadingOlder}
            />
          } />
          <Route path="/articles" element={<Navigate to="/read" replace />} />
          <Route path="/friends" element={<SharedArticles />} />
          <Route path="/shares" element={<Navigate to="/friends" replace />} />
          <Route path="/article/:id" element={<ArticleReader />} />
          {digestsAvailable() ? <>
            <Route path="/digest" element={<DigestList />} />
            <Route path="/digest/:id" element={<DigestReader />} />
          </> : <Route path="/digest/*" element={<Navigate to="/read" replace />} />}
          {isNativeApp() ? <Route path="/collaborate/*" element={<Navigate to="/read" replace />} /> : <>
          <Route path="/collaborate" element={<CollaborativePosts />} />
          <Route path="/collaborate/:id" element={<CollaborativePostDetail />} />
          <Route path="/collaborate/edit/:id" element={<CollaborativePostDetail />} />
          </>}
          <Route path="/users" element={<Users />} />
          <Route path="/user/:userId" element={<UserProfile />} />
          <Route path="/discover" element={<DiscoverFeeds />} />
          <Route path="/lenses/shared" element={<SharedLenses />} />
          <Route path="/lens/:id" element={<LensView />} />
          <Route path="/settings" element={<AccountSettings />} />
          <Route path="/export" element={<Export />} />
          <Route
            path="/admin"
            element={user?.isAdmin ? <AdminPanel /> : <Navigate to="/read" replace />}
          />
        </Routes>

        {/* Keyboard hints: reader list only, desktop only. Sits at the foot of the
            column (sticky while the flat list scrolls) so the paged list ends above it. */}
        {isReadList && (
          <div className="hidden lg:block shrink-0 sticky bottom-0 z-10 touch-hide-kbd">
            <KeyboardHints onOpenShortcuts={() => setShowShortcutsModal(true)} />
          </div>
        )}
      </div>

      <MobileBottomNav obscured={showMobileDrawer || showCommandModal || showShortcutsModal || welcomeOpen || previewOpen || externalArticleOpen} />

      <CommandModal
        isOpen={showCommandModal}
        onClose={() => setShowCommandModal(false)}
      />

      <ShortcutsModal
        isOpen={showShortcutsModal}
        onClose={() => setShowShortcutsModal(false)}
      />

      <ExternalArticleDrawer />

      <FeedPreviewDrawer />

      <WelcomeTour onOpenChange={setWelcomeOpen} />
      <NativePush />
      <AnnouncementDisplay />
    </div>
  );
}
