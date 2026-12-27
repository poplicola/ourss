/**
 * Analytics Service
 *
 * Provides aggregate analytics data from both Umami and internal database metrics.
 * Used by Admin panel and Claude Code for insights generation.
 *
 * Privacy-first: Returns only aggregate, anonymous metrics.
 */

import { NOT_CLIP_FEED } from '../utils/clipFeed';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { getSetting, SETTINGS } from './settingsService';

interface UmamiStats {
  pageviews: { value: number; change: number };
  uniques: { value: number; change: number };
  bounces: { value: number; change: number };
  totaltime: { value: number; change: number };
}

interface UmamiMetric {
  x: string;  // metric name (e.g., page path, event name)
  y: number;  // count
}

interface AnalyticsInsights {
  // Umami web analytics (if configured)
  umami?: {
    pageviews: number;
    uniqueVisitors: number;
    averageVisitTime: number;
    bounceRate: number;
    topPages: Array<{ path: string; views: number }>;
    topEvents: Array<{ event: string; count: number }>;
  };

  // Database metrics
  instance: {
    totalUsers: number;
    activeUsers7d: number;
    activeUsers30d: number;
    totalFeeds: number;
    brokenFeeds: number;
    totalArticles: number;
    articlesLastWeek: number;
  };

  engagement: {
    totalShares: number;
    sharesLastWeek: number;
    totalComments: number;
    commentsLastWeek: number;
    totalLikes: number;
    likesLastWeek: number;
    publicShares: number;
  };

  content: {
    popularFeeds: Array<{
      title: string;
      subscribers: number;
      articles: number;
    }>;
    weakSignals: Array<{
      title: string;
      subscribers: number;
      articles: number;
    }>;
    brokenFeeds: Array<{
      title: string;
      url: string;
      error: string;
    }>;
  };

  habits: {
    digestsGenerated: number;
    digestsLastMonth: number;
    pdfExports: number;
    averageArticlesPerUser: number;
    averageFeedsPerUser: number;
  };

  growth: {
    newUsersLastWeek: number;
    newUsersLastMonth: number;
    newFeedsLastWeek: number;
    retentionRate7d: number;  // % of users who return within 7 days
  };
}

/**
 * Fetch stats from Umami API
 */
async function getUmamiStats(days: number = 7): Promise<UmamiStats | null> {
  const { UMAMI_API_URL } = env;
  const websiteId = await getSetting(SETTINGS.UMAMI_WEBSITE_ID);

  if (!UMAMI_API_URL || !websiteId) {
    console.log('Umami not configured, skipping web analytics');
    return null;
  }

  try {
    const endDate = Date.now();
    const startDate = endDate - (days * 24 * 60 * 60 * 1000);

    const response = await fetch(
      `${UMAMI_API_URL}/websites/${websiteId}/stats?startAt=${startDate}&endAt=${endDate}`,
      {
        headers: {
          'Accept': 'application/json',
        },
      }
    );

    if (!response.ok) {
      console.error('Failed to fetch Umami stats:', response.statusText);
      return null;
    }

    return await response.json();
  } catch (error) {
    console.error('Error fetching Umami stats:', error);
    return null;
  }
}

/**
 * Fetch metrics (pages, events) from Umami
 */
async function getUmamiMetrics(type: 'url' | 'event', days: number = 7): Promise<UmamiMetric[]> {
  const { UMAMI_API_URL } = env;
  const websiteId = await getSetting(SETTINGS.UMAMI_WEBSITE_ID);

  if (!UMAMI_API_URL || !websiteId) {
    return [];
  }

  try {
    const endDate = Date.now();
    const startDate = endDate - (days * 24 * 60 * 60 * 1000);

    const response = await fetch(
      `${UMAMI_API_URL}/websites/${websiteId}/metrics?startAt=${startDate}&endAt=${endDate}&type=${type}`,
      {
        headers: {
          'Accept': 'application/json',
        },
      }
    );

    if (!response.ok) {
      return [];
    }

    const data = await response.json();
    return data || [];
  } catch (error) {
    console.error(`Error fetching Umami ${type} metrics:`, error);
    return [];
  }
}

/**
 * Get comprehensive analytics insights (aggregate data only)
 */
export async function getAnalyticsInsights(): Promise<AnalyticsInsights> {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  // Fetch Umami data
  const umamiStats = await getUmamiStats(7);
  const umamiPages = await getUmamiMetrics('url', 7);
  const umamiEvents = await getUmamiMetrics('event', 7);

  // Database queries
  const [
    totalUsers,
    activeUsers7d,
    activeUsers30d,
    totalFeeds,
    brokenFeeds,
    totalArticles,
    articlesLastWeek,
    totalShares,
    sharesLastWeek,
    totalComments,
    commentsLastWeek,
    totalLikes,
    likesLastWeek,
    publicShares,
    digestsTotal,
    digestsLastMonth,
    newUsersWeek,
    newUsersMonth,
    newFeedsWeek,
  ] = await Promise.all([
    // Users
    prisma.user.count(),
    prisma.user.count({
      where: { firstLoginAt: { gte: weekAgo } },
    }),
    prisma.user.count({
      where: { firstLoginAt: { gte: monthAgo } },
    }),

    // Feeds
    prisma.feed.count({ where: NOT_CLIP_FEED }),
    prisma.feed.count({
      where: { ...NOT_CLIP_FEED, fetchError: { not: null } },
    }),

    // Articles
    prisma.article.count(),
    prisma.article.count({
      where: { createdAt: { gte: weekAgo } },
    }),

    // Shares
    prisma.share.count(),
    prisma.share.count({
      where: { createdAt: { gte: weekAgo } },
    }),

    // Comments
    prisma.comment.count(),
    prisma.comment.count({
      where: { createdAt: { gte: weekAgo } },
    }),

    // Likes
    prisma.like.count(),
    prisma.like.count({
      where: { likedAt: { gte: weekAgo } },
    }),

    // Public shares
    prisma.share.count({
      where: { isPublic: true },
    }),

    // Digests
    prisma.digest.count(),
    prisma.digest.count({
      where: { createdAt: { gte: monthAgo } },
    }),

    // Growth
    prisma.user.count({
      where: { createdAt: { gte: weekAgo } },
    }),
    prisma.user.count({
      where: { createdAt: { gte: monthAgo } },
    }),
    prisma.feed.count({
      where: { ...NOT_CLIP_FEED, createdAt: { gte: weekAgo } },
    }),
  ]);

  // Popular feeds
  const popularFeeds = await prisma.feed.findMany({
    where: NOT_CLIP_FEED,
    select: {
      title: true,
      _count: {
        select: {
          subscriptions: true,
          articles: true,
        },
      },
    },
    orderBy: {
      subscriptions: { _count: 'desc' },
    },
    take: 10,
  });

  // Weak signals (feeds with 1-3 subscribers)
  const weakSignals = await prisma.feed.findMany({
    where: {
      subscriptions: {
        some: {},  // Has at least one subscriber
      },
    },
    select: {
      title: true,
      _count: {
        select: {
          subscriptions: true,
          articles: true,
        },
      },
    },
    orderBy: {
      subscriptions: { _count: 'asc' },
    },
    take: 10,
  });

  // Filter weak signals to 1-3 subscribers only
  const filteredWeakSignals = weakSignals.filter(
    f => f._count.subscriptions >= 1 && f._count.subscriptions <= 3
  );

  // Broken feeds
  const brokenFeedsList = await prisma.feed.findMany({
    where: {
      fetchError: { not: null },
    },
    select: {
      title: true,
      url: true,
      fetchError: true,
    },
    orderBy: {
      lastFetchedAt: 'desc',
    },
    take: 10,
  });

  // Calculate averages
  const averageArticlesPerUser = totalUsers > 0
    ? Math.round(totalArticles / totalUsers)
    : 0;
  const averageFeedsPerUser = totalUsers > 0
    ? Math.round(totalFeeds / totalUsers)
    : 0;

  // Calculate retention rate (% of users from 7 days ago who were active in last 7 days)
  const usersFrom7DaysAgo = await prisma.user.count({
    where: {
      createdAt: {
        gte: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
        lt: weekAgo,
      },
    },
  });

  const retainedUsers = await prisma.user.count({
    where: {
      createdAt: {
        gte: new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
        lt: weekAgo,
      },
      firstLoginAt: {
        gte: weekAgo,  // Logged in within last 7 days
      },
    },
  });

  const retentionRate7d = usersFrom7DaysAgo > 0
    ? Math.round((retainedUsers / usersFrom7DaysAgo) * 100)
    : 0;

  // Build insights object
  const insights: AnalyticsInsights = {
    instance: {
      totalUsers,
      activeUsers7d,
      activeUsers30d,
      totalFeeds,
      brokenFeeds,
      totalArticles,
      articlesLastWeek,
    },
    engagement: {
      totalShares,
      sharesLastWeek,
      totalComments,
      commentsLastWeek,
      totalLikes,
      likesLastWeek,
      publicShares,
    },
    content: {
      popularFeeds: popularFeeds.map(f => ({
        title: f.title,
        subscribers: f._count.subscriptions,
        articles: f._count.articles,
      })),
      weakSignals: filteredWeakSignals.map(f => ({
        title: f.title,
        subscribers: f._count.subscriptions,
        articles: f._count.articles,
      })),
      brokenFeeds: brokenFeedsList.map(f => ({
        title: f.title,
        url: f.url,
        error: f.fetchError || 'Unknown error',
      })),
    },
    habits: {
      digestsGenerated: digestsTotal,
      digestsLastMonth,
      pdfExports: 0,  // TODO: Track PDF exports when implemented
      averageArticlesPerUser,
      averageFeedsPerUser,
    },
    growth: {
      newUsersLastWeek: newUsersWeek,
      newUsersLastMonth: newUsersMonth,
      newFeedsLastWeek: newFeedsWeek,
      retentionRate7d,
    },
  };

  // Add Umami data if available
  if (umamiStats) {
    insights.umami = {
      pageviews: umamiStats.pageviews.value,
      uniqueVisitors: umamiStats.uniques.value,
      averageVisitTime: Math.round(umamiStats.totaltime.value / umamiStats.uniques.value),
      bounceRate: Math.round(umamiStats.bounces.value),
      topPages: umamiPages.slice(0, 10).map(p => ({
        path: p.x,
        views: p.y,
      })),
      topEvents: umamiEvents.slice(0, 10).map(e => ({
        event: e.x,
        count: e.y,
      })),
    };
  }

  return insights;
}

/**
 * Generate AI insights from analytics data
 * (Called by Claude Code or admin panel)
 */
export async function generateInsightsNarrative(insights: AnalyticsInsights): Promise<string> {
  const narratives: string[] = [];

  // Instance health
  const activePercentage = insights.instance.totalUsers > 0
    ? Math.round((insights.instance.activeUsers7d / insights.instance.totalUsers) * 100)
    : 0;

  narratives.push(`**Instance Health**: ${insights.instance.totalUsers} total users, ${insights.instance.activeUsers7d} active in the last 7 days (${activePercentage}% activity rate).`);

  // Engagement trends
  if (insights.engagement.sharesLastWeek > 0 || insights.engagement.commentsLastWeek > 0) {
    narratives.push(`**Engagement**: ${insights.engagement.sharesLastWeek} shares and ${insights.engagement.commentsLastWeek} comments this week. Community is actively discussing content.`);
  } else {
    narratives.push(`**Engagement**: Quiet week with ${insights.engagement.likesLastWeek} likes. Consider encouraging sharing and discussion.`);
  }

  // Content discovery
  if (insights.content.weakSignals.length > 0) {
    const topWeak = insights.content.weakSignals[0];
    narratives.push(`**Weak Signal**: "${topWeak.title}" is a hidden gem with only ${topWeak.subscribers} subscribers but ${topWeak.articles} articles. Consider featuring it.`);
  }

  // System health
  if (insights.instance.brokenFeeds > 0) {
    narratives.push(`**⚠️ System Alert**: ${insights.instance.brokenFeeds} feeds are failing to fetch. Check admin panel for details.`);
  }

  // Growth
  if (insights.growth.newUsersLastWeek > 0) {
    narratives.push(`**Growth**: ${insights.growth.newUsersLastWeek} new users joined this week. Welcome to the community!`);
  }

  // Habits
  narratives.push(`**Reading Habits**: Users average ${insights.habits.averageFeedsPerUser} feeds and ${insights.habits.averageArticlesPerUser} articles each.`);

  return narratives.join('\n\n');
}
