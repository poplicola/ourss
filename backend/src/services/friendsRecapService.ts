/**
 * Calm "Since you were last here" Friends recap service (Track 5 owned).
 * Surfaces 1-3 notable shares or active threads since a returning member's
 * previous visit without unread-badge anxiety.
 */

import { prisma } from '../config/database';
import { excludedUsers } from './moderationService';

export interface FriendsRecapHighlight {
  articleId: string;
  latestCommentId?: string;
  shareId: string | null;
  title: string;
  feedTitle: string;
  kind: 'share' | 'discussion';
  actorName: string;
  actorUsername: string;
  note: string | null;
  commentCount: number;
  at: string;
}

export interface FriendsRecapPayload {
  lastVisitAt: string | null;
  newSharesCount: number;
  newCommentsCount: number;
  highlights: FriendsRecapHighlight[];
}

export async function getFriendsSinceLastVisit(userId: string): Promise<FriendsRecapPayload> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { lastFriendsVisitAt: true },
  });
  const lastVisitAt = user?.lastFriendsVisitAt ?? null;
  if (!lastVisitAt) {
    return {
      lastVisitAt: null,
      newSharesCount: 0,
      newCommentsCount: 0,
      highlights: [],
    };
  }

  const excluded = await excludedUsers(userId);
  const where = {
    createdAt: { gt: lastVisitAt },
    userId: { notIn: [userId, ...excluded] },
    user: { suspended: false },
  };
  const candidates = {
    orderBy: { createdAt: 'desc' as const },
    distinct: ['articleId' as const],
    take: 12,
    include: {
      user: { select: { username: true, displayName: true } },
      article: {
        select: {
          title: true,
          feed: { select: { title: true } },
          _count: { select: { comments: { where } } },
        },
      },
    },
  };

  // Take distinct articles within each tier so a busy thread cannot crowd
  // out the others. Counts cover the full interval, including repeat activity.
  const [newSharesCount, newCommentsCount, discussions, noted, shares] = await Promise.all([
    prisma.share.count({ where }),
    prisma.comment.count({ where }),
    prisma.comment.findMany({ ...candidates, where }),
    prisma.share.findMany({ ...candidates, where: { ...where, note: { not: '' } } }),
    prisma.share.findMany({ ...candidates, where }),
  ]);

  // Lead with the most active recent thread. Keep newest first on ties.
  discussions.sort((a, b) => b.article._count.comments - a.article._count.comments);
  const seen = new Set<string>();
  const highlights: FriendsRecapHighlight[] = [];
  for (const item of [...discussions, ...noted, ...shares]) {
    if (seen.has(item.articleId)) continue;
    seen.add(item.articleId);
    const discussion = 'content' in item;
    highlights.push({
      articleId: item.articleId,
      shareId: discussion ? null : item.id,
      latestCommentId: discussion ? item.id : undefined,
      title: item.article.title,
      feedTitle: item.article.feed.title,
      kind: discussion ? 'discussion' : 'share',
      actorName: item.user.displayName || item.user.username,
      actorUsername: item.user.username,
      note: (discussion ? item.content : item.note)?.trim().slice(0, 320) || null,
      commentCount: item.article._count.comments,
      at: item.createdAt.toISOString(),
    });
    if (highlights.length === 3) break;
  }

  return { lastVisitAt: lastVisitAt.toISOString(), newSharesCount, newCommentsCount, highlights };
}

export async function markFriendsVisited(userId: string): Promise<string> {
  const now = new Date();
  await prisma.user.update({
    where: { id: userId },
    data: { lastFriendsVisitAt: now },
  });
  return now.toISOString();
}
