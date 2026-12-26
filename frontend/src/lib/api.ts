import { getDownloadedArticle, setArticleState } from './offline';
import { flushAuthStorage } from './authStorage';
import { communityFetch } from './community';
// API client for ourss backend

const API_BASE = '/api';

interface RequestOptions extends RequestInit {
  token?: string;
}

async function request<T>(endpoint: string, options: RequestOptions = {}): Promise<T> {
  const { token, ...fetchOptions } = options;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...fetchOptions.headers as Record<string, string>,
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await communityFetch(`${API_BASE}${endpoint}`, {
    ...fetchOptions,
    headers,
  });

  if (!response.ok) {
    // Handle 401 Unauthorized - token expired or invalid
    // Only trigger logout/redirect if this was an authenticated request (had a token)
    if (response.status === 401 && token) {
      // Import auth store dynamically to avoid circular dependency
      const { useAuthStore } = await import('../store/useStore');
      const clearAuth = useAuthStore.getState().clearAuth;
      clearAuth();
      await flushAuthStorage();

      // Redirect to login page
      window.location.href = '/login';

      throw new Error('Session expired. Please login again.');
    }

    const errorBody = await response.json().catch(() => ({ error: 'Request failed' }));
    const err = new Error(errorBody.error || `HTTP ${response.status}`) as Error & {
      status?: number;
      code?: string;
      upstreamStatus?: number;
      articleId?: string;
    };
    err.status = response.status;
    if (typeof errorBody.code === 'string') err.code = errorBody.code;
    if (typeof errorBody.upstreamStatus === 'number') err.upstreamStatus = errorBody.upstreamStatus;
    if (typeof errorBody.articleId === 'string') err.articleId = errorBody.articleId;
    throw err;
  }

  if (response.status === 204) {
    return {} as T;
  }

  return response.json();
}

// Auth
export const auth = {
  register: (data: { username: string; email: string; password: string; displayName?: string; inviteCode: string; acceptedRules?: boolean }) =>
    request<{ user: any; token: string; refreshToken?: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  login: (data: { usernameOrEmail: string; password: string }) =>
    request<{ user: any; token: string; refreshToken?: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Demo communities only: sign in as the shared read-only guest
  demo: () => request<{ user: any; token: string; refreshToken?: string }>('/auth/demo', { method: 'POST' }),

  getMe: (token: string) => request<any>('/auth/me', { token }),

  updateProfile: (
    token: string,
    data: {
      displayName?: string;
      bio?: string;
      avatar?: string;
      defaultPublicShares?: boolean;
      emailActivityNotifications?: boolean;
      emailActivityFrequency?: 'immediate' | 'batched' | 'daily' | 'off';
      emailOnboarding?: boolean;
    }
  ) =>
    request<any>('/auth/profile', {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  uploadAvatar: async (token: string, file: File) => {
    const formData = new FormData();
    formData.append('avatar', file);

    const res = await communityFetch(`${API_BASE}/auth/avatar`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
      },
      body: formData,
    });

    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: 'Upload failed' }));
      throw new Error(error.error || 'Upload failed');
    }

    return res.json();
  },

  updatePassword: (token: string, data: { currentPassword: string; newPassword: string }) =>
    request<void>('/auth/password', {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  markWelcomeTourSeen: (token: string) =>
    request<{ success: boolean }>('/auth/welcome-tour-seen', {
      method: 'POST',
      token,
    }),

  markMastodonFeatureSeen: (token: string) =>
    request<{ success: boolean }>('/auth/mastodon-feature-seen', {
      method: 'POST',
      token,
    }),

  forgotPassword: (data: { email: string }) =>
    request<{ message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  resetPassword: (data: { token: string; newPassword: string }) =>
    request<{ message: string }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

// Feeds
export type FeedCadence = 'today' | 'lens' | 'digest';

export const feeds = {
  getAll: (token: string) => request<any[]>('/feeds', { token }),

  subscribe: (token: string, data: { url: string; folderId?: string; customTitle?: string; cadence?: FeedCadence }) =>
    request<any>('/feeds/subscribe', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  unsubscribe: (token: string, subscriptionId: string) =>
    request<void>(`/feeds/${subscriptionId}`, {
      method: 'DELETE',
      token,
    }),

  update: (token: string, subscriptionId: string, data: { title?: string; folderId?: string | null; cadence?: FeedCadence }) =>
    request<any>(`/feeds/${subscriptionId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  refresh: (token: string, feedId: string) =>
    request<{ success: boolean; articlesAdded: number }>(`/feeds/${feedId}/refresh`, {
      method: 'POST',
      token,
    }),

  detect: (token: string, url: string) =>
    request<{ feeds: Array<{ url: string; title: string; description?: string }> }>('/feeds/detect', {
      method: 'POST',
      token,
      body: JSON.stringify({ url }),
    }),

  importOpml: async (token: string, file: File) => {
    const formData = new FormData();
    formData.append('file', file);

    const response = await communityFetch('/api/feeds/import-opml', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
      },
      body: formData,
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Upload failed' }));
      throw new Error(error.error || `HTTP ${response.status}`);
    }

    return response.json();
  },

  exportOpml: async (token: string) => {
    const response = await communityFetch('/api/feeds/export-opml', {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      throw new Error('Export failed');
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ourss-feeds-${new Date().toISOString().split('T')[0]}.opml`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  },
};

// Articles
export const articles = {
  getAll: (
    token: string,
    params?: {
      limit?: number;
      offset?: number;
      unread?: boolean;
      liked?: boolean;
      feedId?: string;
      folderId?: string;
      search?: string;
      archive?: 'true' | 'false' | 'all';
      bucket?: 'today' | 'recent' | 'fading';
    }
  ) => {
    const queryParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) {
          queryParams.append(key, String(value));
        }
      });
    }
    return request<{ articles: any[]; total: number; limit: number; offset: number; hasMore: boolean }>(
      `/articles?${queryParams}`,
      { token }
    );
  },

  getOne: async (token: string, id: string) => {
    if (!navigator.onLine) {
      const saved = await getDownloadedArticle(id, token);
      if (saved) return saved;
      throw new Error('This article has not been downloaded. Connect to read it.');
    }
    try { return await request<any>(`/articles/${id}`, { token }); }
    catch (error) {
      // Never mask an authorization/server response with a stale private copy.
      if (error instanceof TypeError || !navigator.onLine) {
        const saved = await getDownloadedArticle(id, token);
        if (saved) return saved;
      }
      throw error;
    }
  },

  markRead: (token: string, id: string) => setArticleState(id, { read: true }, token),

  markUnread: (token: string, id: string) => setArticleState(id, { read: false }, token),

  like: (token: string, id: string) => setArticleState(id, { liked: true }, token),

  unlike: (token: string, id: string) => setArticleState(id, { liked: false }, token),

  getSubscription: (token: string, id: string) =>
    request<{ subscribed: boolean }>(`/articles/${id}/subscription`, { token }),

  subscribe: (token: string, id: string) =>
    request<{ message: string }>(`/articles/${id}/subscribe`, { method: 'POST', token }),

  unsubscribe: (token: string, id: string) =>
    request<void>(`/articles/${id}/unsubscribe`, { method: 'DELETE', token }),

  markAllRead: (
    token: string,
    scope: { feedId?: string; folderId?: string; bucket?: 'today' | 'recent' | 'fading'; beforeDate?: string } = {}
  ) => {
    const queryParams = new URLSearchParams();
    if (scope.feedId) queryParams.append('feedId', scope.feedId);
    if (scope.folderId) queryParams.append('folderId', scope.folderId);
    if (scope.bucket) queryParams.append('bucket', scope.bucket);
    if (scope.beforeDate) queryParams.append('beforeDate', scope.beforeDate);
    return request<{ markedCount: number }>(`/articles/mark-all-read?${queryParams}`, {
      method: 'POST',
      token,
    });
  },

  // One request for a whole page of the paged Read list
  markReadBatch: (token: string, articleIds: string[]) =>
    request<{ markedCount: number }>('/articles/mark-read', {
      method: 'POST',
      token,
      body: JSON.stringify({ articleIds }),
    }),

  markUnreadBatch: (token: string, articleIds: string[]) =>
    request<{ unmarkedCount: number }>('/articles/mark-unread', {
      method: 'POST',
      token,
      body: JSON.stringify({ articleIds }),
    }),

  getUnreadCount: (token: string, feedId?: string, folderId?: string) => {
    const queryParams = new URLSearchParams();
    if (feedId) queryParams.append('feedId', feedId);
    if (folderId) queryParams.append('folderId', folderId);
    return request<{ count: number }>(`/articles/unread-count?${queryParams}`, { token });
  },
};

// Comments
export const comments = {
  create: (token: string, data: { articleId: string; content: string; quote?: string; parentId?: string; mentions?: string[] }) =>
    request<any>('/comments', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  getForArticle: (token: string, articleId: string) =>
    request<any[]>(`/comments/article/${articleId}`, { token }),

  update: (token: string, id: string, content: string) =>
    request<any>(`/comments/${id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ content }),
    }),

  delete: (token: string, id: string) =>
    request<void>(`/comments/${id}`, { method: 'DELETE', token }),
};

// Social
export const social = {
  share: (token: string, data: { articleId: string; note?: string; isPublic?: boolean; mentions?: string[] }) =>
    request<any>('/social/share', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  shareLink: (
    token: string,
    data: {
      url: string;
      note?: string;
      isPublic?: boolean;
      mentions?: string[];
      fallbackTitle?: string;
      fallbackExcerpt?: string;
    }
  ) =>
    request<any>('/social/share-link', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  getShares: (token: string, params?: { limit?: number; offset?: number }) => {
    const queryParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) {
          queryParams.append(key, String(value));
        }
      });
    }
    return request<any[]>(`/social/shares?${queryParams}`, { token });
  },

  // The Friends feed: one row per article with a share or a comment, latest activity first.
  // Communities on a server from before November 2026 have no conversations endpoint;
  // for those, show shares in the same row shape so Friends still works.
  getConversations: async (token: string, params: { limit: number; offset: number; view?: 'all' | 'discussions' | 'shares' }) => {
    let failure: unknown;
    const viewParam = params.view && params.view !== 'all' ? `&view=${encodeURIComponent(params.view)}` : '';
    try {
      const rows = await request<any[]>(`/social/conversations?limit=${params.limit}&offset=${params.offset}${viewParam}`, { token });
      if (Array.isArray(rows)) return rows;
      failure = new Error('Unexpected response');
    } catch (error) {
      failure = error;
    }
    try {
      const shares = await request<any[]>(`/social/shares?limit=${params.limit}&offset=${params.offset}`, { token });
      if (!Array.isArray(shares)) throw failure;
      return shares.map((share) => ({
        article: share.article,
        latest: { kind: 'share', id: share.id, at: share.createdAt, user: share.user, text: share.note ?? null, quote: null, isPublic: share.isPublic },
        myShareId: null,
      }));
    } catch {
      throw failure;
    }
  },

  getSinceLastVisit: (token: string) =>
    request<{
      lastVisitAt: string | null;
      newSharesCount: number;
      newCommentsCount: number;
      highlights: Array<{
        articleId: string;
        shareId: string | null;
        title: string;
        feedTitle: string;
        kind: 'share' | 'discussion';
        actorName: string;
        actorUsername: string;
        note: string | null;
        commentCount: number;
        at: string;
      }>;
    }>('/social/since-last-visit', { token }),

  markFriendsVisited: (token: string) =>
    request<{ lastVisitAt: string }>('/social/mark-friends-visited', {
      method: 'POST',
      token,
    }),

  getShare: (id: string, token?: string | null) =>
    request<any>(`/social/s/${encodeURIComponent(id)}`, {
      ...(token ? { token } : {}),
    }),

  updateShareVisibility: (token: string, id: string, isPublic: boolean) =>
    request<{ id: string; isPublic: boolean; articleId: string }>(`/social/share/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ isPublic }),
    }),

  deleteShare: (token: string, id: string) =>
    request<void>(`/social/share/${id}`, { method: 'DELETE', token }),

  follow: (token: string, userId: string) =>
    request<void>(`/social/follow/${userId}`, { method: 'POST', token }),

  unfollow: (token: string, userId: string) =>
    request<void>(`/social/follow/${userId}`, { method: 'DELETE', token }),

  getFollowing: (token: string) => request<any[]>('/social/following', { token }),

  getFollowers: (token: string) => request<any[]>('/social/followers', { token }),

  searchUsers: (token: string, query: string, limit?: number) => {
    const params = new URLSearchParams({ q: query });
    if (limit) params.append('limit', String(limit));
    return request<any[]>(`/social/users/search?${params}`, { token });
  },

  getAllUsers: (token: string) => request<any[]>('/social/users', { token }),

  getUserShares: (token: string, userId: string, params?: { limit?: number; offset?: number }) => {
    const queryParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) {
          queryParams.append(key, String(value));
        }
      });
    }
    return request<{ user: any; shares: any[] }>(`/social/users/${userId}/shares?${queryParams}`, { token });
  },
};

// Notifications
export const notifications = {
  getAll: (token: string, params?: { limit?: number; offset?: number; unreadOnly?: boolean }) => {
    const queryParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) {
          queryParams.append(key, String(value));
        }
      });
    }
    return request<{ notifications: any[]; unreadCount: number }>(`/notifications?${queryParams}`, { token });
  },

  markRead: (token: string, id: string) =>
    request<void>(`/notifications/${id}/read`, { method: 'POST', token }),

  markAllRead: (token: string) =>
    request<void>('/notifications/mark-all-read', { method: 'POST', token }),
};

// Folders
export const folders = {
  getAll: (token: string) => request<any[]>('/folders', { token }),

  create: (token: string, data: { name: string; parentId?: string }) =>
    request<any>('/folders', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  update: (token: string, id: string, data: { name?: string; parentId?: string | null }) =>
    request<any>(`/folders/${id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  delete: (token: string, id: string) =>
    request<void>(`/folders/${id}`, { method: 'DELETE', token }),

  moveSubscription: (token: string, folderId: string, subscriptionId: string) =>
    request<void>(`/folders/${folderId}/move-subscription`, {
      method: 'POST',
      token,
      body: JSON.stringify({ subscriptionId }),
    }),

  removeSubscription: (token: string, subscriptionId: string) =>
    request<void>('/folders/remove-subscription', {
      method: 'POST',
      token,
      body: JSON.stringify({ subscriptionId }),
    }),
};

// Instance
export const instance = {
  getInfo: () => request<{
    name: string;
    description?: string;
    allowRegistration: boolean;
    version: string;
    userCount?: number;
  }>('/instance'),
};

// Collaborative Posts
export const collaborative = {
  getOpportunities: (token: string) => request<any[]>('/collaborative/opportunities', { token }),

  createPost: (token: string, data: {
    triggerArticleId: string;
    title: string;
    summary?: string;
    inviteUserIds?: string[]
  }) =>
    request<any>('/collaborative/posts', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  getPosts: (token: string, params?: { status?: 'draft' | 'published' | 'all'; myContributions?: boolean }) => {
    const queryParams = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined) {
          queryParams.append(key, String(value));
        }
      });
    }
    return request<any[]>(`/collaborative/posts?${queryParams}`, { token });
  },

  getPost: (token: string, id: string) => request<any>(`/collaborative/posts/${id}`, { token }),

  joinPost: (token: string, id: string) =>
    request<any>(`/collaborative/posts/${id}/join`, { method: 'POST', token }),

  addSection: (token: string, postId: string, content: string) =>
    request<any>(`/collaborative/posts/${postId}/sections`, {
      method: 'POST',
      token,
      body: JSON.stringify({ content }),
    }),

  updateSection: (token: string, postId: string, sectionId: string, content: string) =>
    request<any>(`/collaborative/posts/${postId}/sections/${sectionId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ content }),
    }),

  deleteSection: (token: string, postId: string, sectionId: string) =>
    request<void>(`/collaborative/posts/${postId}/sections/${sectionId}`, {
      method: 'DELETE',
      token
    }),

  publishPost: (token: string, id: string, isPublic: boolean) =>
    request<any>(`/collaborative/posts/${id}/publish`, {
      method: 'PATCH',
      token,
      body: JSON.stringify({ isPublic }),
    }),
};

// Public API (no authentication required)
export const publicApi = {
  getInstance: () =>
    request<{
      name: string;
      description: string;
      allowRegistration: boolean;
      version: string;
      userCount: number;
      demo?: boolean;
    }>('/instance'),

  getPublicShares: (params?: { limit?: number; offset?: number }) => {
    const searchParams = new URLSearchParams();
    if (params?.limit) searchParams.set('limit', params.limit.toString());
    if (params?.offset) searchParams.set('offset', params.offset.toString());
    const query = searchParams.toString();
    return request<{
      shares: Array<{
        id: string;
        note: string | null;
        isPublic: boolean;
        createdAt: string;
        user: {
          id: string;
          username: string;
          displayName: string | null;
          avatar: string | null;
        };
        article: {
          id: string;
          title: string;
          url: string;
          excerpt: string | null;
          content: string;
          imageUrl: string | null;
          publishedAt: string | null;
          feed: {
            id: string;
            title: string;
            siteUrl: string | null;
          };
          _count: {
            comments: number;
            shares: number;
            likes: number;
          };
        };
      }>;
      pagination: {
        total: number;
        limit: number;
        offset: number;
        hasMore: boolean;
      };
    }>(`/social/public-shares${query ? `?${query}` : ''}`);
  },

  getPublicPosts: (params?: { limit?: number; offset?: number }) => {
    const searchParams = new URLSearchParams();
    if (params?.limit) searchParams.set('limit', params.limit.toString());
    if (params?.offset) searchParams.set('offset', params.offset.toString());
    const query = searchParams.toString();
    return request<{
      posts: Array<{
        id: string;
        title: string;
        summary: string | null;
        status: string;
        isPublic: boolean;
        publishedAt: string | null;
        triggerArticle: {
          id: string;
          title: string;
          url: string;
          excerpt: string | null;
          imageUrl: string | null;
          feed: {
            id: string;
            title: string;
          };
        };
        authors: Array<{
          id: string;
          role: string;
          user: {
            id: string;
            username: string;
            displayName: string | null;
            avatar: string | null;
          };
        }>;
        sections: Array<{
          id: string;
          authorId: string;
          order: number;
        }>;
      }>;
      pagination: {
        total: number;
        limit: number;
        offset: number;
        hasMore: boolean;
      };
    }>(`/collaborative/public-posts${query ? `?${query}` : ''}`);
  },

  getPublicUsers: () =>
    request<{
      users: Array<{
        id: string;
        username: string;
        displayName: string | null;
        avatar: string | null;
        bio: string | null;
        publicShareCount: number;
      }>;
    }>('/social/public-users'),

  getPublicPost: (id: string) =>
    request<{
      id: string;
      title: string;
      summary: string | null;
      status: string;
      isPublic: boolean;
      publishedAt: string | null;
      createdAt: string;
      triggerArticle: {
        id: string;
        title: string;
        url: string;
        excerpt: string | null;
        content: string;
        imageUrl: string | null;
        publishedAt: string | null;
        feed: {
          id: string;
          title: string;
          siteUrl: string | null;
        };
      };
      authors: Array<{
        id: string;
        role: string;
        user: {
          id: string;
          username: string;
          displayName: string | null;
          avatar: string | null;
          bio: string | null;
        };
      }>;
      sections: Array<{
        id: string;
        content: string;
        order: number;
        author: {
          id: string;
          username: string;
          displayName: string | null;
          avatar: string | null;
        };
      }>;
    }>(`/collaborative/public-posts/${id}`),
};

// Mastodon Integration
export const mastodon = {
  // Start OAuth connection flow
  connect: (token: string, instance: string) =>
    request<{ authUrl: string }>('/mastodon/connect', {
      method: 'POST',
      token,
      body: JSON.stringify({ instance }),
    }),

  // Disconnect Mastodon account
  disconnect: (token: string) =>
    request<{ success: boolean }>('/mastodon/disconnect', {
      method: 'DELETE',
      token,
    }),

  // Update auto-post setting
  updateSettings: (token: string, autoPost: boolean) =>
    request<{ success: boolean; autoPost: boolean }>('/mastodon/settings', {
      method: 'PATCH',
      token,
      body: JSON.stringify({ autoPost }),
    }),

  // Get current Mastodon connection status
  getStatus: (token: string) =>
    request<{
      connected: boolean;
      instance?: string;
      username?: string;
      autoPost?: boolean;
      error?: string;
    }>('/mastodon/status', { token }),
};

// Announcements
export interface Announcement {
  id: string;
  title: string;
  content: string;
  type: 'modal' | 'notification';
  priority: number;
  isActive: boolean;
  startsAt: string;
  expiresAt: string | null;
  targetRole: string | null;
  createdAt: string;
  updatedAt?: string;
  createdBy: {
    id: string;
    username: string;
    displayName: string | null;
  };
  _count?: {
    dismissals: number;
  };
}

export const announcements = {
  // Get active announcements for the current user
  getActive: (token: string) =>
    request<{ announcements: Announcement[] }>('/announcements/active', { token }),

  // Dismiss an announcement
  dismiss: (token: string, id: string) =>
    request<{ success: boolean }>(`/announcements/${id}/dismiss`, {
      method: 'POST',
      token,
    }),
};

// Admin Announcements
export const adminAnnouncements = {
  // Get all announcements (admin only)
  getAll: (token: string, params?: { active?: boolean }) => {
    const queryParams = new URLSearchParams();
    if (params?.active !== undefined) {
      queryParams.append('active', String(params.active));
    }
    return request<{ announcements: Announcement[] }>(`/admin/announcements?${queryParams}`, { token });
  },

  // Create a new announcement
  create: (token: string, data: {
    title: string;
    content: string;
    type?: 'modal' | 'notification';
    priority?: number;
    isActive?: boolean;
    startsAt?: string;
    expiresAt?: string | null;
    targetRole?: 'user' | 'admin' | null;
  }) =>
    request<Announcement>('/admin/announcements', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  // Update an announcement
  update: (token: string, id: string, data: {
    title?: string;
    content?: string;
    type?: 'modal' | 'notification';
    priority?: number;
    isActive?: boolean;
    startsAt?: string;
    expiresAt?: string | null;
    targetRole?: 'user' | 'admin' | null;
  }) =>
    request<Announcement>(`/admin/announcements/${id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  // Delete an announcement
  delete: (token: string, id: string) =>
    request<void>(`/admin/announcements/${id}`, {
      method: 'DELETE',
      token,
    }),
};

// ================================================
// Switchboard Search, Discovery & Lenses
// ================================================

export interface CommunityReader {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
}

export interface CitedByEntry {
  userId: string;
  username: string;
  displayName: string | null;
}

export interface DiscoveryCandidate {
  id: string;
  title: string;
  url: string;
  feedUrl: string | null;
  siteUrl: string | null;
  description: string | null;
  imageUrl: string | null;
  source: 'platform' | 'site' | 'directory' | 'community' | 'footnote' | 'person' | 'web';
  platform?: string;
  topics?: string[];
  cadenceLabel: string | null;
  lastPostAt: string | null;
  subscriberCount?: number;
  subscribers?: CommunityReader[];
  citedCount?: number;
  citedBy?: CitedByEntry[];
  isSubscribed: boolean;
  subscriptionId: string | null;
  currentCadence: string | null;
  note?: string | null;
  verified?: boolean;
}

export interface FootnoteSource {
  id: string;
  url: string;
  feedUrl: string | null;
  title: string;
  description: string | null;
  siteUrl: string | null;
  imageUrl: string | null;
  sourceType: string;
  citedCount: number;
  citedBy: CitedByEntry[];
  sampleArticleId?: string | null;
  cadenceLabel: string | null;
  lastPostAt?: string | null;
  isSubscribed: boolean;
}

export interface FeedPreviewResult {
  url: string;
  feedId: string | null;
  title: string;
  description: string | null;
  siteUrl: string | null;
  imageUrl: string | null;
  postCount: number;
  cadenceLabel: string;
  lastPostAt: string | null;
  recentPosts: Array<{
    id?: string;
    title: string;
    url: string;
    publishedAt: string | null;
    excerpt: string;
  }>;
  communityReaders: CommunityReader[];
  isSubscribed: boolean;
  subscriptionId: string | null;
  currentCadence: FeedCadence | string | null;
}

export interface SavedLens {
  id: string;
  userId: string;
  name: string;
  query: string;
  description: string | null;
  cadence: FeedCadence;
  isShared: boolean;
  createdAt: string;
  updatedAt: string;
  isMine?: boolean;
  user?: CommunityReader;
  _count?: {
    pins: number;
  };
  pins?: Array<{ id?: string; url: string }>;
}

export interface ProvenanceBadge {
  kind: 'smallweb' | 'blogroll' | 'footnote' | 'marginalia' | 'arena' | 'hn' | 'scholar' | 'rss' | 'craft';
  label: string;
  detail?: string;
}

export type OpenWebSourceFilter =
  | 'all'
  | 'smallweb'
  | 'marginalia'
  | 'arena'
  | 'hn'
  | 'scholar'
  | 'neighborhood';

export interface HumanWebSourceStatus {
  source: string;
  label: string;
  status: 'ok' | 'empty' | 'unavailable';
  count: number;
  reason?: string;
}

export interface HumanWebArticle {
  id: string;
  url: string;
  domain: string;
  title: string;
  excerpt: string | null;
  author: string | null;
  siteName: string;
  siteUrl: string;
  feedUrl: string | null;
  isSubscribed: boolean;
  publishedAt: string | null;
  source: 'marginalia' | 'smallweb' | 'arena' | 'hn' | 'scholar' | 'blogroll';
  badges: ProvenanceBadge[];
  vouchedByFeeds?: string[];
  vouchedByMembers?: string[];
  discussionUrl?: string | null;
  isDomainCard?: boolean;
}

export interface OpenWebSearchResponse {
  query: string;
  source: string;
  articles: HumanWebArticle[];
  sourcesChecked: HumanWebSourceStatus[];
  smallWebDomainCount: number;
  blogrollEdgeCount: number;
  totalAvailable?: number;
}

export interface NeighborhoodSite {
  domain: string;
  url: string;
  feedUrl: string | null;
  title: string;
  vouchedBy: Array<{ feedId: string; feedTitle: string; edgeKind: 'blogroll' | 'outlink'; seenCount: number }>;
  voucherCount: number;
  totalCitations: number;
  inSmallWeb: boolean;
  isSubscribed: boolean;
  lastSeenAt: string;
}

export interface NeighborhoodResponse {
  sites: NeighborhoodSite[];
  totalEdges: number;
  totalCitations?: number;
  crawledFeedCount: number;
  lastMinedAt: string | null;
  stats?: {
    feedsCrawled?: number;
    crawledFeedCount?: number;
    totalCitations?: number;
    edgesTotal?: number;
    totalEdges?: number;
  };
}

export interface ExternalArticleReadResult {
  url: string;
  canonicalUrl: string;
  domain: string;
  title: string;
  byline: string | null;
  siteName: string;
  siteUrl: string;
  publishedAt: string | null;
  excerpt: string | null;
  imageUrl?: string | null;
  contentHtml: string;
  wordCount: number;
  readingMinutes: number;
  feedUrl: string | null;
  feedTitle: string | null;
  isSubscribed: boolean;
  isInteractiveApp?: boolean;
  craft: {
    htmlBytes: number;
    scriptCount: number;
    trackerCount: number;
    hasRss: boolean;
    rssSinceYear: number | null;
  };
  badges: ProvenanceBadge[];
  discussionUrl?: string | null;
}

export interface PinnedLensArticle {
  id: string;
  lensId: string;
  userId: string;
  url: string;
  domain: string;
  title: string;
  excerpt: string | null;
  author: string | null;
  siteName: string | null;
  siteUrl: string | null;
  feedUrl: string | null;
  publishedAt: string | null;
  note: string | null;
  badges: ProvenanceBadge[];
  createdAt: string;
  pinnedAt?: string;
}

export interface PinLensArticlePayload {
  url: string;
  title: string;
  excerpt?: string | null;
  author?: string | null;
  siteName?: string | null;
  siteUrl?: string | null;
  feedUrl?: string | null;
  publishedAt?: string | null;
  note?: string | null;
  badges?: ProvenanceBadge[];
}

export interface LensArticlesResponse {
  hasMore: boolean;
  lens: SavedLens;
  articles: SearchArticleResult[];
  pinnedArticles?: PinnedLensArticle[];
  total: number;
  limit: number;
  offset: number;
}

export interface SearchArticleResult {
  id: string;
  feedId: string;
  title: string;
  excerpt: string | null;
  author?: string | null;
  url: string;
  imageUrl?: string | null;
  publishedAt: string | null;
  createdAt?: string;
  feed: {
    id: string;
    title: string;
    siteUrl: string | null;
    imageUrl?: string | null;
  };
  isRead: boolean;
  isLiked: boolean;
  _count: {
    comments: number;
    shares: number;
    likes: number;
  };
  matchSnippet: string | null;
  matchSnippetPlain: string | null;
  matchingComments: Array<{
    id: string;
    content: string;
    quote: string | null;
    createdAt: string;
    user: CommunityReader;
  }>;
}

export interface SearchFeedResult {
  id: string;
  url: string;
  title: string;
  originalTitle?: string;
  description: string | null;
  siteUrl: string | null;
  imageUrl: string | null;
  subscriberCount: number;
  isSubscribed: boolean;
  subscriptionId: string | null;
  cadence: string | null;
  cadenceLabel: string | null;
}

export interface SearchPersonResult {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
  bio?: string | null;
  feedCount: number;
}

export interface SearchFacetsResponse {
  feeds: Array<{
    id: string;
    title: string;
    originalTitle?: string;
    url: string;
    siteUrl: string | null;
    imageUrl: string | null;
    unreadCount: number;
    isSubscribed: boolean;
    subscriptionId: string | null;
    cadence: string | null;
    subscriberCount: number;
  }>;
  people: Array<{
    id: string;
    username: string;
    displayName: string | null;
    avatar: string | null;
    feedCount: number;
  }>;
  folders: Array<{ id: string; name: string }>;
  topics: string[];
  topicCounts: Array<{ topic: string; count: number }>;
  cited: Array<{
    id: string;
    title: string;
    url: string;
    feedUrl: string | null;
    citedCount: number;
    isSubscribed: boolean;
  }>;
  lenses: SavedLens[];
}

export interface SearchResponse {
  hasMore: boolean;
  query: string;
  parsed: any;
  articles: SearchArticleResult[];
  feeds: SearchFeedResult[];
  people: SearchPersonResult[];
  lenses: SavedLens[];
  discovery: DiscoveryCandidate[];
  discoveryMeta?: {
    mode: string;
    footnotes: FootnoteSource[];
    communityFeeds: DiscoveryCandidate[];
    platformResults: DiscoveryCandidate[];
    directoryResults: DiscoveryCandidate[];
  };
  total: number;
  limit: number;
  offset: number;
}

export interface DiscoveryResolution {
  query: string;
  mode: string;
  candidates: DiscoveryCandidate[];
  footnotes: FootnoteSource[];
  communityFeeds: DiscoveryCandidate[];
  platformResults: DiscoveryCandidate[];
  directoryResults: DiscoveryCandidate[];
}

export interface DirectoryFeedItem {
  id?: string;
  title: string;
  url: string;
  feedUrl: string;
  siteUrl?: string | null;
  description?: string | null;
  topics?: string[];
  cadenceLabel?: string | null;
  isSubscribed: boolean;
  subscriptionId: string | null;
  currentCadence: string | null;
}

export interface PopularFeedItem {
  id: string;
  url: string;
  title: string;
  description: string | null;
  siteUrl: string | null;
  imageUrl: string | null;
  subscriberCount: number;
  isSubscribed: boolean;
  subscriptionId: string | null;
  cadence: string | null;
  cadenceLabel: string | null;
  lastPostAt?: string | null;
  subscribers?: CommunityReader[];
}

export interface StarterPack {
  id: string;
  name: string;
  description: string;
  icon: string;
  feeds: Array<{
    url: string;
    title: string;
    description: string;
  }>;
}

export const search = {
  query: (token: string, params: { q: string; limit?: number; offset?: number }) => {
    const queryParams = new URLSearchParams();
    queryParams.set('q', params.q);
    if (params.limit !== undefined) queryParams.set('limit', String(params.limit));
    if (params.offset !== undefined) queryParams.set('offset', String(params.offset));
    return request<SearchResponse>(`/search?${queryParams}`, { token });
  },

  facets: (token: string) => request<SearchFacetsResponse>('/search/facets', { token }),
};

export const discover = {
  resolve: (token: string, q: string) => {
    const queryParams = new URLSearchParams({ q });
    return request<DiscoveryResolution>(`/discover/resolve?${queryParams}`, { token });
  },

  preview: (token: string, url: string) =>
    request<FeedPreviewResult>('/discover/preview', {
      method: 'POST',
      token,
      body: JSON.stringify({ url }),
    }),

  footnotes: (token: string) => request<{ sources: FootnoteSource[] }>('/discover/footnotes', { token }),

  directory: (token: string, params?: { q?: string; topic?: string; limit?: number; offset?: number }) => {
    const queryParams = new URLSearchParams();
    if (params?.q) queryParams.set('q', params.q);
    if (params?.topic) queryParams.set('topic', params.topic);
    if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
    if (params?.offset !== undefined) queryParams.set('offset', String(params.offset));
    return request<{ total?: number; limit?: number; offset?: number; hasMore?: boolean; feeds: DirectoryFeedItem[]; topics: Array<{ topic: string; count: number }> }>(
      `/discover/directory?${queryParams}`,
      { token }
    );
  },

  readBy: (token: string, username: string) =>
    request<{ user: CommunityReader & { bio?: string | null }; feeds: PopularFeedItem[] }>(
      `/discover/readby/${encodeURIComponent(username.replace(/^@/, ''))}`,
      { token }
    ),

  popular: (token: string, limit?: number) => {
    const queryParams = new URLSearchParams();
    if (limit !== undefined) queryParams.set('limit', String(limit));
    const qs = queryParams.toString();
    return request<{ feeds: PopularFeedItem[] }>(`/discover/popular${qs ? `?${qs}` : ''}`, { token });
  },

  onboardingContext: (token: string) =>
    request<{
      instanceName: string;
      instanceDescription: string | null;
      hostPicks: Array<{ url: string; title: string; note?: string }>;
      recentShares: Array<{
        id: string;
        articleId: string;
        title: string;
        feedTitle: string;
        note: string | null;
        createdAt: string;
        commentCount: number;
        sharer: {
          id: string;
          username: string;
          displayName: string | null;
          avatar: string | null;
        };
      }>;
    }>('/discover/onboarding-context', { token }),

  starterPacks: (token: string) =>
    request<{ starterPacks: StarterPack[] }>('/discover/starter-packs', { token }),

  bulkSubscribe: (token: string, data: { feedUrls: string[]; folderId?: string; cadence?: FeedCadence }) =>
    request<{
      success: boolean;
      summary: { total: number; subscribed: number; skipped: number; errors: number };
      errors?: Array<{ url: string; error: string }>;
    }>('/discover/bulk-subscribe', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  openWeb: (token: string, q: string, source?: OpenWebSourceFilter | string, limit?: number) => {
    const queryParams = new URLSearchParams({ q });
    if (source) queryParams.set('source', source);
    if (limit !== undefined) queryParams.set('limit', String(limit));
    return request<OpenWebSearchResponse>(`/discover/open-web?${queryParams}`, { token });
  },

  neighborhood: (token: string, q?: string, limit?: number) => {
    const queryParams = new URLSearchParams();
    if (q && q.trim()) queryParams.set('q', q.trim());
    if (limit !== undefined) queryParams.set('limit', String(limit));
    const qs = queryParams.toString();
    return request<NeighborhoodResponse>(`/discover/neighborhood${qs ? `?${qs}` : ''}`, { token });
  },

  readArticle: (
    token: string,
    url: string,
    opts?: { fallbackTitle?: string; fallbackExcerpt?: string | null }
  ) =>
    request<ExternalArticleReadResult>('/discover/read-article', {
      method: 'POST',
      token,
      body: JSON.stringify({
        url,
        ...(opts?.fallbackTitle ? { fallbackTitle: opts.fallbackTitle } : {}),
        ...(opts?.fallbackExcerpt ? { fallbackExcerpt: opts.fallbackExcerpt } : {}),
      }),
    }),
};

export const lenses = {
  getAll: (token: string, params?: { q?: string; limit?: number; offset?: number }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.offset !== undefined) query.set('offset', String(params.offset));
    return request<{
      mine: SavedLens[]; community: SavedLens[]; total: number; limit: number; offset: number; hasMore: boolean;
    }>(params ? `/lenses?${query}` : '/lenses', { token });
  },

  create: (token: string, data: {
    name: string;
    query: string;
    description?: string;
    cadence?: FeedCadence;
    isShared?: boolean;
  }) =>
    request<SavedLens>('/lenses', {
      method: 'POST',
      token,
      body: JSON.stringify(data),
    }),

  update: (token: string, id: string, data: {
    name?: string;
    query?: string;
    description?: string | null;
    cadence?: FeedCadence;
    isShared?: boolean;
  }) =>
    request<SavedLens>(`/lenses/${id}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(data),
    }),

  remove: (token: string, id: string) =>
    request<void>(`/lenses/${id}`, {
      method: 'DELETE',
      token,
    }),

  getArticles: (token: string, id: string, params?: { limit?: number; offset?: number }) => {
    const queryParams = new URLSearchParams();
    if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
    if (params?.offset !== undefined) queryParams.set('offset', String(params.offset));
    const qs = queryParams.toString();
    return request<LensArticlesResponse>(`/lenses/${id}/articles${qs ? `?${qs}` : ''}`, { token });
  },

  pinArticle: (token: string, lensId: string, payload: PinLensArticlePayload) =>
    request<PinnedLensArticle>(`/lenses/${lensId}/pins`, {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    }),

  unpinArticle: (token: string, lensId: string, pinId: string) =>
    request<void>(`/lenses/${lensId}/pins/${pinId}`, {
      method: 'DELETE',
      token,
    }),
};
