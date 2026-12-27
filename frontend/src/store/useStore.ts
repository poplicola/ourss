import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { discardOfflineAccount } from '../lib/offline';
import { communityStorageKey, communityOrigin, isNativeApp } from '../lib/community';
import { authStorage } from '../lib/authStorage';
import type { FeedCadence, ProvenanceBadge, SavedLens, SearchFacetsResponse } from '../lib/api';

interface User {
  id: string;
  username: string;
  email: string;
  displayName: string | null;
  avatar: string | null;
  bio: string | null;
  isAdmin?: boolean;
  role?: string;
  hasSeenWelcomeTour?: boolean;
  defaultPublicShares?: boolean;
  emailActivityNotifications?: boolean;
  emailActivityFrequency?: 'immediate' | 'batched' | 'daily' | 'off';
  emailOnboarding?: boolean;
  onboardingStepSent?: number;
}

interface AuthState {
  user: User | null;
  token: string | null;
  refreshToken: string | null;
  updateSession: (token: string, refreshToken: string) => void;
  setAuth: (user: User, token: string, refreshToken?: string) => void;
  updateUser: (user: User) => void;
  clearAuth: () => void;
  isAuthenticated: boolean;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      token: null,
      refreshToken: null,
      updateSession: (token, refreshToken) => set({ token, refreshToken }),
      isAuthenticated: false,
      setAuth: (user, token, refreshToken) => { if (useAuthStore.getState().user?.id !== user.id) purgeOfflineAccount(); resetPrivateState(); set({ user, token, refreshToken: refreshToken ?? null, isAuthenticated: true }); },
      updateUser: (userData) => set((state) => ({
        user: state.user ? { ...state.user, ...userData } : userData
      })),
      clearAuth: () => { purgeOfflineAccount(); resetPrivateState(); set({ user: null, token: null, refreshToken: null, isAuthenticated: false }); },
    }),
    {
      name: communityStorageKey('ourss-auth'),
      storage: createJSONStorage(() => authStorage),
      // On web, keep refreshToken in the HttpOnly cookie instead of localStorage.
      partialize: (state) => (
        isNativeApp()
          ? state
          : { user: state.user, token: state.token, isAuthenticated: state.isAuthenticated }
      ),
    }
  )
);

interface Article {
  id: string;
  title: string;
  excerpt?: string;
  content: string;
  url: string;
  imageUrl?: string;
  publishedAt?: string;
  isRead: boolean;
  isLiked: boolean;
  feed: {
    id: string;
    title: string;
    siteUrl?: string;
  };
  _count: {
    comments: number;
    shares: number;
    likes: number;
  };
}

interface ArticlesState {
  articles: Article[];
  selectedArticle: Article | null;
  filter: 'all' | 'unread' | 'liked';
  // Inkwell-style fade bucket within the fresh window. null = All or Liked.
  bucket: 'today' | 'recent' | 'fading' | null;
  searchQuery: string;
  sharedArticles: Article[];
  currentContext: 'articles' | 'shared';
  // Epoch ms of the last successful list load, for the "updated" stamp
  loadedAt: number | null;
  setLoadedAt: (loadedAt: number) => void;
  setArticles: (articles: Article[]) => void;
  setSelectedArticle: (article: Article | null) => void;
  setFilter: (filter: 'all' | 'unread' | 'liked') => void;
  setBucket: (bucket: 'today' | 'recent' | 'fading' | null) => void;
  setSearchQuery: (query: string) => void;
  setSharedArticles: (articles: Article[]) => void;
  setCurrentContext: (context: 'articles' | 'shared') => void;
  updateArticle: (id: string, updates: Partial<Article>) => void;
}

function normalizeView(filter: unknown, bucket: unknown): Pick<ArticlesState, 'filter' | 'bucket'> {
  if (filter === 'archive' || filter === 'all') return { filter: 'all', bucket: null };
  if (filter === 'liked') return { filter, bucket: null };
  return {
    filter: 'unread',
    bucket: filter === 'unread' && (bucket === 'recent' || bucket === 'fading') ? bucket : 'today',
  };
}

export const useArticlesStore = create<ArticlesState>()(
  persist(
    (set) => ({
      articles: [],
      selectedArticle: null,
      // /read opens on Today: unread articles from the last day.
      filter: 'unread',
      bucket: 'today',
      searchQuery: '',
      sharedArticles: [],
      currentContext: 'articles',
      loadedAt: null,
      setLoadedAt: (loadedAt) => set({ loadedAt }),
      setArticles: (articles) => set({ articles }),
      setSelectedArticle: (article) => set({ selectedArticle: article }),
      setFilter: (filter) => set(state => normalizeView(filter, state.bucket)),
      setBucket: (bucket) => set({ bucket }),
      setSearchQuery: (query) => set({ searchQuery: query }),
      setSharedArticles: (articles) => set({ sharedArticles: articles }),
      setCurrentContext: (context) => set({ currentContext: context }),
      updateArticle: (id, updates) =>
        set((state) => ({
          articles: state.articles.map((article) =>
            article.id === id ? { ...article, ...updates } : article
          ),
          sharedArticles: state.sharedArticles.map((article) =>
            article.id === id ? { ...article, ...updates } : article
          ),
          selectedArticle:
            state.selectedArticle?.id === id
              ? { ...state.selectedArticle, ...updates }
              : state.selectedArticle,
        })),
    }),
    {
      name: communityStorageKey('ourss-articles'),
      // Articles are always refetched; persisting them produced stale lists.
      // Version 1 drops any `articles` array left over from earlier builds.
      // Version 2 drops a saved search: nothing in the reader sets one, and a
      // leftover value silently filtered the list.
      version: 3,
      migrate: (persisted) => {
        const state = persisted as { filter?: unknown; bucket?: unknown } | null;
        return normalizeView(state?.filter, state?.bucket);
      },
      partialize: (state) => ({
        filter: state.filter,
        bucket: state.bucket,
      }),
    }
  )
);

export interface FeedSubscription {
  id: string;
  title: string;
  unreadCount?: number;
  cadence?: FeedCadence;
  folderId?: string | null;
  feed: {
    id: string;
    url: string;
    title: string;
    description?: string;
    siteUrl?: string;
    imageUrl?: string;
    fetchError?: string | null;
    failCount?: number;
    lastSuccessAt?: string | null;
    lastFetchedAt?: string | null;
  };
}

type Feed = FeedSubscription;

interface FeedsState {
  feeds: Feed[];
  selectedFeedId: string | null;
  selectedFolderId: string | null;
  setFeeds: (feeds: Feed[]) => void;
  setSelectedFeedId: (id: string | null) => void;
  setSelectedFolderId: (id: string | null) => void;
  decrementUnreadCount: (feedId: string, count?: number) => void;
}

export const useFeedsStore = create<FeedsState>()(
  persist(
    (set) => ({
      feeds: [],
      selectedFeedId: null,
      selectedFolderId: null,
      setFeeds: (feeds) => set({ feeds }),
      setSelectedFeedId: (id) => set({ selectedFeedId: id }),
      setSelectedFolderId: (id) => set({ selectedFolderId: id }),
      decrementUnreadCount: (feedId, count = 1) =>
        set((state) => ({
          feeds: state.feeds.map((feed) =>
            feed.feed.id === feedId
              ? { ...feed, unreadCount: Math.max(0, (feed.unreadCount ?? 0) - count) }
              : feed
          ),
        })),
    }),
    {
      name: communityStorageKey('ourss-feeds'),
      // Feed lists and selections belong to a session, never to another account.
      partialize: () => ({}),
      merge: (_persisted, current) => current,
    }
  )
);


interface LikedArticlesState {
  likedArticleIds: Set<string>;
  addLikedArticle: (id: string) => void;
  removeLikedArticle: (id: string) => void;
  isArticleLiked: (id: string) => boolean;
}

export const useLikedArticlesStore = create<LikedArticlesState>()(
  persist(
    (set, get) => ({
      likedArticleIds: new Set(),
      addLikedArticle: (id) =>
        set((state) => ({
          likedArticleIds: new Set([...state.likedArticleIds, id]),
        })),
      removeLikedArticle: (id) =>
        set((state) => {
          const newSet = new Set(state.likedArticleIds);
          newSet.delete(id);
          return { likedArticleIds: newSet };
        }),
      isArticleLiked: (id) => get().likedArticleIds.has(id),
    }),
    {
      name: communityStorageKey('ourss-liked-articles'),
      partialize: () => ({}),
      merge: (_persisted, current) => current,
    }
  )
);

interface Notification {
  id: string;
  type: string;
  content: string;
  read: boolean;
  createdAt: string;
  fromUser: {
    id: string;
    username: string;
    displayName?: string;
    avatar?: string;
  };
  share?: {
    id: string;
    article: {
      id: string;
      title: string;
    };
  };
  comment?: {
    id: string;
    article: {
      id: string;
      title: string;
    };
  };
}

interface NotificationsState {
  notifications: Notification[];
  unreadCount: number;
  setNotifications: (notifications: Notification[]) => void;
  setUnreadCount: (count: number) => void;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  addNotification: (notification: Notification) => void;
}

export const useNotificationsStore = create<NotificationsState>()(
  (set) => ({
    notifications: [],
    unreadCount: 0,
    setNotifications: (notifications) => set({ notifications }),
    setUnreadCount: (count) => set({ unreadCount: count }),
    markAsRead: (id) =>
      set((state) => ({
        notifications: state.notifications.map((notification) =>
          notification.id === id ? { ...notification, read: true } : notification
        ),
        unreadCount: Math.max(0, state.unreadCount - 1),
      })),
    markAllAsRead: () =>
      set((state) => ({
        notifications: state.notifications.map((notification) => ({
          ...notification,
          read: true,
        })),
        unreadCount: 0,
      })),
    addNotification: (notification) =>
      set((state) => ({
        notifications: [notification, ...state.notifications],
        unreadCount: notification.read ? state.unreadCount : state.unreadCount + 1,
      })),
  })
);

interface Folder {
  id: string;
  userId: string;
  name: string;
  parentId?: string;
  createdAt: string;
  subscriptions: any[];
  children: Folder[];
  unreadCount?: number;
  _count: {
    subscriptions: number;
  };
}

interface FoldersState {
  folders: Folder[];
  setFolders: (folders: Folder[]) => void;
  addFolder: (folder: Folder) => void;
  updateFolder: (id: string, updates: Partial<Folder>) => void;
  removeFolder: (id: string) => void;
  decrementUnreadCount: (folderId: string, count?: number) => void;
}

export const useFoldersStore = create<FoldersState>()(
  (set) => ({
    folders: [],
    setFolders: (folders) => set({ folders }),
    addFolder: (folder) =>
      set((state) => ({
        folders: [...state.folders, folder],
      })),
    updateFolder: (id, updates) =>
      set((state) => ({
        folders: state.folders.map((folder) =>
          folder.id === id ? { ...folder, ...updates } : folder
        ),
      })),
    removeFolder: (id) =>
      set((state) => ({
        folders: state.folders.filter((folder) => folder.id !== id),
      })),
    decrementUnreadCount: (folderId, count = 1) =>
      set((state) => ({
        folders: state.folders.map((folder) =>
          folder.id === folderId
            ? { ...folder, unreadCount: Math.max(0, (folder.unreadCount ?? 0) - count) }
            : folder
        ),
      })),
  })
);


function normalizePinUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

export interface PinnedUrlRef {
  lensId: string;
  lensName: string;
  pinId?: string;
}

interface LensesState {
  mine: SavedLens[];
  community: SavedLens[];
  loaded: boolean;
  pinnedByUrl: Record<string, PinnedUrlRef>;
  hydratedPinLensIds: Record<string, true>;
  setLenses: (mine: SavedLens[], community: SavedLens[]) => void;
  addLens: (lens: SavedLens) => void;
  updateLens: (id: string, updates: Partial<SavedLens>) => void;
  removeLens: (id: string) => void;
  registerPins: (lensId: string, lensName: string, pins: Array<{ id?: string; url: string }>) => void;
  registerPin: (lensId: string, lensName: string, url: string, pinId?: string) => void;
  unregisterPin: (lensId: string, url: string) => void;
}

export const useLensesStore = create<LensesState>()((set) => ({
  mine: [],
  community: [],
  loaded: false,
  pinnedByUrl: {},
  hydratedPinLensIds: {},
  setLenses: (mine, community) =>
    set((state) => {
      const safeMine = Array.isArray(mine) ? mine : [];
      const safeCommunity = Array.isArray(community) ? community : [];
      const nextPinned = { ...state.pinnedByUrl };
      const nextHydrated = { ...state.hydratedPinLensIds };
      for (const lens of safeMine) {
        if (Array.isArray(lens.pins)) {
          nextHydrated[lens.id] = true;
          for (const pin of lens.pins) {
            const key = normalizePinUrl(pin.url);
            if (key) {
              nextPinned[key] = { lensId: lens.id, lensName: lens.name, pinId: pin.id };
            }
          }
        }
      }
      return {
        mine: safeMine,
        community: safeCommunity,
        loaded: true,
        pinnedByUrl: nextPinned,
        hydratedPinLensIds: nextHydrated,
      };
    }),
  addLens: (lens) =>
    set((state) => ({
      mine: [lens, ...state.mine.filter((l) => l.id !== lens.id)],
    })),
  updateLens: (id, updates) =>
    set((state) => {
      const nextPinned = { ...state.pinnedByUrl };
      if (updates.name) {
        for (const [urlKey, ref] of Object.entries(nextPinned)) {
          if (ref.lensId === id) {
            nextPinned[urlKey] = { ...ref, lensName: updates.name };
          }
        }
      }
      return {
        mine: state.mine.map((l) => (l.id === id ? { ...l, ...updates } : l)),
        community: state.community.map((l) => (l.id === id ? { ...l, ...updates } : l)),
        pinnedByUrl: nextPinned,
      };
    }),
  removeLens: (id) =>
    set((state) => {
      const nextPinned: Record<string, PinnedUrlRef> = {};
      for (const [urlKey, ref] of Object.entries(state.pinnedByUrl)) {
        if (ref.lensId !== id) nextPinned[urlKey] = ref;
      }
      const nextHydrated = { ...state.hydratedPinLensIds };
      delete nextHydrated[id];
      return {
        mine: state.mine.filter((l) => l.id !== id),
        pinnedByUrl: nextPinned,
        hydratedPinLensIds: nextHydrated,
      };
    }),
  registerPins: (lensId, lensName, pins) =>
    set((state) => {
      const nextPinned: Record<string, PinnedUrlRef> = {};
      for (const [urlKey, ref] of Object.entries(state.pinnedByUrl)) {
        if (ref.lensId !== lensId) nextPinned[urlKey] = ref;
      }
      for (const pin of pins) {
        const key = normalizePinUrl(pin.url);
        if (key) {
          nextPinned[key] = { lensId, lensName, pinId: pin.id };
        }
      }
      return {
        pinnedByUrl: nextPinned,
        hydratedPinLensIds: { ...state.hydratedPinLensIds, [lensId]: true },
      };
    }),
  registerPin: (lensId, lensName, url, pinId) =>
    set((state) => {
      const key = normalizePinUrl(url);
      if (!key) return state;
      return {
        pinnedByUrl: {
          ...state.pinnedByUrl,
          [key]: { lensId, lensName, pinId },
        },
      };
    }),
  unregisterPin: (lensId, url) =>
    set((state) => {
      const key = normalizePinUrl(url);
      if (!key || state.pinnedByUrl[key]?.lensId !== lensId) return state;
      const nextPinned = { ...state.pinnedByUrl };
      delete nextPinned[key];
      return { pinnedByUrl: nextPinned };
    }),
}));

interface FeedPreviewState {
  previewUrl: string | null;
  openPreview: (url: string) => void;
  closePreview: () => void;
}

export const useFeedPreviewStore = create<FeedPreviewState>()((set) => ({
  previewUrl: null,
  openPreview: (url) => set({ previewUrl: url }),
  closePreview: () => set({ previewUrl: null }),
}));

export interface ExternalArticleTarget {
  url: string;
  title?: string;
  badges?: ProvenanceBadge[];
  feedUrl?: string | null;
  siteName?: string;
  excerpt?: string | null;
  author?: string | null;
  siteUrl?: string | null;
  publishedAt?: string | null;
  discussionUrl?: string | null;
}

interface ExternalArticleState {
  article: ExternalArticleTarget | null;
  openArticle: (article: ExternalArticleTarget) => void;
  closeArticle: () => void;
}

export const useExternalArticleStore = create<ExternalArticleState>()((set) => ({
  article: null,
  openArticle: (article) => set({ article }),
  closeArticle: () => set({ article: null }),
}));

interface SearchFacetsState {
  facets: SearchFacetsResponse | null;
  version: number;
  setFacets: (facets: SearchFacetsResponse) => void;
  invalidate: () => void;
}

export const useSearchFacetsStore = create<SearchFacetsState>()((set) => ({
  facets: null,
  version: 0,
  setFacets: (facets) => set({
    facets: {
      feeds: Array.isArray(facets?.feeds) ? facets.feeds : [],
      people: Array.isArray(facets?.people) ? facets.people : [],
      folders: Array.isArray(facets?.folders) ? facets.folders : [],
      topics: Array.isArray(facets?.topics) ? facets.topics : [],
      topicCounts: Array.isArray(facets?.topicCounts) ? facets.topicCounts : [],
      cited: Array.isArray(facets?.cited) ? facets.cited : [],
      lenses: Array.isArray(facets?.lenses) ? facets.lenses : [],
    },
  }),
  invalidate: () => set((state) => ({ version: state.version + 1 })),
}));


/** Clear every account-specific in-memory view when identity changes. */
function resetPrivateState() {
  useArticlesStore.setState({ articles: [], selectedArticle: null, sharedArticles: [], searchQuery: '', filter: 'unread', bucket: 'today', currentContext: 'articles' });
  useFeedsStore.setState({ feeds: [], selectedFeedId: null, selectedFolderId: null });
  useLikedArticlesStore.setState({ likedArticleIds: new Set() });
  useNotificationsStore.setState({ notifications: [], unreadCount: 0 });
  useFoldersStore.setState({ folders: [] });
  useLensesStore.setState({ mine: [], community: [], loaded: false, pinnedByUrl: {}, hydratedPinLensIds: {} });
  useFeedPreviewStore.setState({ previewUrl: null });
  useExternalArticleStore.setState({ article: null });
  useSearchFacetsStore.setState({ facets: null, version: 0 });
}

function purgeOfflineAccount() {
  const user = useAuthStore.getState().user;
  if (user) discardOfflineAccount(communityOrigin(), user.id);
}
