export type { Announcement } from '../../lib/api';

export type Tab =
  | 'stats'
  | 'users'
  | 'feeds'
  | 'analytics'
  | 'integrations'
  | 'announcements'
  | 'config';

export interface Stats {
  totalUsers: number;
  activeUsers: number;
  totalFeeds: number;
  totalArticles: number;
  totalSubscriptions: number;
  totalShares: number;
  totalComments: number;
  brokenFeeds: number;
  popularFeeds: Array<{
    id: string;
    title: string;
    url: string;
    _count: { subscriptions: number };
  }>;
  recentUsers: Array<{
    id: string;
    username: string;
    displayName: string;
    createdAt: string;
  }>;
}

export interface User {
  id: string;
  username: string;
  email: string;
  displayName: string | null;
  avatar: string | null;
  role: string;
  isAdmin: boolean;
  createdAt: string;
  firstLoginAt: string | null;
  _count: {
    subscriptions: number;
    followers: number;
    following: number;
    shares: number;
    comments: number;
  };
}

export interface Feed {
  id: string;
  url: string;
  title: string;
  description: string | null;
  siteUrl: string | null;
  lastFetchedAt: string | null;
  lastSuccessAt: string | null;
  fetchError: string | null;
  createdAt: string;
  _count: {
    subscriptions: number;
    articles: number;
  };
}

export interface InstanceConfig {
  id: string;
  name: string;
  description: string | null;
  allowRegistration: boolean;
  maxUsers: number;
  createdAt: string;
  updatedAt: string;
}

export interface StarterFeed {
  url: string;
  title: string;
  note?: string;
}

export interface AnalyticsInsights {
  umami?: {
    pageviews: number;
    uniqueVisitors: number;
    averageVisitTime: number;
    bounceRate: number;
    topPages: Array<{ path: string; views: number }>;
    topEvents: Array<{ event: string; count: number }>;
  };
  instance: {
    totalUsers: number;
    activeUsers7d: number;
    activeUsers30d: number;
    totalFeeds: number;
    brokenFeeds: number;
    totalArticles: number;
  };
  engagement: {
    totalShares: number;
    sharesLastWeek: number;
    totalComments: number;
    commentsLastWeek: number;
  };
  content: {
    popularFeeds: Array<{ title: string; subscribers: number }>;
    weakSignals: Array<{ title: string; subscribers: number }>;
    brokenFeeds: Array<{ title: string; url: string; error: string }>;
  };
  growth: {
    newUsersLastWeek: number;
    newUsersLastMonth: number;
    retentionRate7d: number;
  };
}

export interface IntegrationStatus {
  openai: {
    configured: boolean;
    digestEnabled: boolean;
    digestSchedule: string | null;
  };
  email: {
    configured: boolean;
    fromEmail: string | null;
    fromName: string | null;
    tableDigestEnabled?: boolean;
    tableDigestSchedule?: string;
    onboardingEnabled?: boolean;
    activityNotificationsEnabled?: boolean;
  };
  deepLinks?: {
    configured: boolean;
    iosTeamId: string | null;
    iosBundleId: string;
    iosAppStoreId: string | null;
    iosTestflightUrl?: string | null;
    androidPackage: string | null;
    androidFingerprints: string[];
  };
  analytics: {
    configured: boolean;
    websiteId: string | null;
    scriptUrl: string | null;
  };
}

export type Integrations = IntegrationStatus;
