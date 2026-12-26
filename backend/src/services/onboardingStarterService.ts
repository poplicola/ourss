/**
 * First-run onboarding context service (Track 2 owned).
 * Supplies optional host-curated starter feeds (works with zero external services)
 * plus recent Friends shares so WelcomeTour shows live reading-room value immediately.
 */

import { prisma } from '../config/database';
import { excludedUsers } from './moderationService';
import { getHostStarterFeeds, type HostStarterFeed } from './settingsService';

export interface OnboardingRecentShare {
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
}

export interface OnboardingContext {
  instanceName: string;
  instanceDescription: string | null;
  hostPicks: HostStarterFeed[];
  recentShares: OnboardingRecentShare[];
}

export async function getOnboardingContext(userId: string): Promise<OnboardingContext> {
  const excluded = await excludedUsers(userId);
  const [instance, hostPicks, shares] = await Promise.all([
    prisma.instance.findFirst({ select: { name: true, description: true } }),
    getHostStarterFeeds(),
    prisma.share.findMany({
      where: {
        userId: { notIn: [userId, ...excluded] },
        user: { suspended: false },
      },
      orderBy: { createdAt: 'desc' },
      take: 4,
      include: {
        user: {
          select: { id: true, username: true, displayName: true, avatar: true },
        },
        article: {
          select: {
            id: true,
            title: true,
            feed: { select: { title: true } },
            _count: {
              select: {
                comments: { where: { userId: { notIn: excluded }, user: { suspended: false } } },
              },
            },
          },
        },
      },
    }),
  ]);

  return {
    instanceName: instance?.name || 'ourss',
    instanceDescription: instance?.description || null,
    hostPicks,
    recentShares: shares.map((s) => ({
      id: s.id,
      articleId: s.article.id,
      title: s.article.title,
      feedTitle: s.article.feed.title,
      note: s.note,
      createdAt: s.createdAt.toISOString(),
      commentCount: s.article._count.comments,
      sharer: s.user,
    })),
  };
}
