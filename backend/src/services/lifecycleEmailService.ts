/**
 * Finite 3-touch onboarding emails + batched human pull (@mention / reply) emails (Track 4 owned).
 *
 * Strictly optional: safely no-ops whenever Resend isn't configured or the admin
 * toggles are off. Never spams existing pre-feature members (guarded by enabledAt
 * timestamp and account age).
 */

import cron, { type ScheduledTask } from 'node-cron';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { getEmailFeatureFlags, isEmailConfigured } from './settingsService';
import { getInstanceBranding, sendEmail } from './emailService';
import {
  buildUnsubscribeUrl,
  escapeEmailHtml,
  renderEmailFrame,
  safeEmailHref,
} from './emailLayout';

export interface LifecycleShareSnippet {
  articleId: string;
  title: string;
  feedTitle: string;
  sharerName: string;
  note: string | null;
}

export interface ActivityEmailItem {
  kind: 'mention' | 'comment_on_share' | 'comment_reply' | 'comment_thread_reply';
  actorName: string;
  articleId: string;
  articleTitle: string;
  commentId: string;
  excerpt: string;
  quote?: string | null;
  notificationId?: string;
  threadKey?: string;
}

function letterBranding(opts: { baseUrl: string; instanceName: string }) {
  const baseUrl = (safeEmailHref(opts.baseUrl) || safeEmailHref(env.BASE_URL) || 'http://localhost:3000').replace(/\/+$/, '');
  const instanceName = (opts.instanceName?.trim() || 'ourss').replace(/\bourss\b/gi, 'ourss');
  return { baseUrl, instanceName };
}

function recentStories(baseUrl: string, shares: LifecycleShareSnippet[], limit: number) {
  return shares.slice(0, limit).map((share) => {
    const url = `${baseUrl}/article/${encodeURIComponent(share.articleId)}`;
    const byline = `${share.sharerName} · ${share.feedTitle}`;
    const note = share.note?.trim();
    return {
      html: `<div class="story-item">
        <div class="story-meta">${escapeEmailHtml(byline)}</div>
        <h2 class="story-title"><a href="${escapeEmailHtml(url)}">${escapeEmailHtml(share.title)}</a></h2>
        ${note ? `<blockquote class="story-quote">“${escapeEmailHtml(note)}”</blockquote>` : ''}
      </div>`,
      text: [byline, share.title, note && `“${note}”`, url].filter(Boolean).join('\n'),
    };
  });
}

function storyList(stories: { html: string }[]) {
  return stories.length ? `<div class="story-list">${stories.map(row => row.html).join('')}</div>` : '';
}

function doorway(url: string, label: string) {
  return `<div style="margin-top: 24px;"><a class="btn-ink" href="${escapeEmailHtml(url)}">${escapeEmailHtml(label)} →</a></div>`;
}

function unsubscribeHeaders(url: string) {
  return {
    'List-Unsubscribe': `<${url}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

export function renderWelcomeEmailHtml(opts: {
  instanceName: string;
  baseUrl: string;
  recipientName: string;
  recentShares: LifecycleShareSnippet[];
  unsubscribeUrl?: string;
}): { subject: string; html: string; text: string } {
  const { baseUrl, instanceName } = letterBranding(opts);
  const greeting = `Welcome to the table, ${opts.recipientName}.`;
  const [lead, ...more] = recentStories(baseUrl, opts.recentShares, 3);
  const intro = lead
    ? 'We saved you a seat. Here’s a piece a friend passed along.'
    : 'We’re glad you’re here. Bring a piece you love whenever you like.';
  const steps = [
    'Keep a small shelf. Read a few writers you love.',
    'Pass a link with a note about what caught your eye.',
    'Let the rest wait for Sunday’s digest.',
  ];
  const url = `${baseUrl}/friends`;
  return {
    subject: `Welcome to ${instanceName}`,
    html: renderEmailFrame({
      instanceName,
      baseUrl,
      preheader: intro,
      bodyHtml: `
        <h1>${escapeEmailHtml(greeting)}</h1>
        <p class="letter-intro">${intro}</p>
        ${lead ? `<div class="lead-story">${lead.html}</div>` : ''}
        ${doorway(url, 'Open the Table')}
        <div class="rule-box">${steps.map((line, index) =>
          `<div class="step"><span class="step-num">0${index + 1}</span>${line}</div>`
        ).join('')}</div>
        ${more.length ? `<h2>Also on the table</h2>${storyList(more)}` : ''}`,
      unsubscribeUrl: opts.unsubscribeUrl,
      footerNote: 'We’ll send at most two more orientation notes.',
      unsubscribeLabel: 'Skip orientation notes',
    }),
    text: [
      greeting, intro, lead?.text, `Open the Table → ${url}`,
      steps.map((line, i) => `${i + 1}. ${line}`).join('\n'),
      ...more.map(row => row.text),
    ].filter(Boolean).join('\n\n'),
  };
}

export function renderDay3NudgeEmailHtml(opts: {
  instanceName: string;
  baseUrl: string;
  recipientName: string;
  recentShares: LifecycleShareSnippet[];
  unsubscribeUrl?: string;
}): { subject: string; html: string; text: string } {
  const { baseUrl, instanceName } = letterBranding(opts);
  const greeting = `Hi ${opts.recipientName},`;
  const intro = 'Whose writing do you always make time for? Two or three feeds are plenty to start with.';
  const stories = recentStories(baseUrl, opts.recentShares, 2);
  const url = `${baseUrl}/discover`;
  return {
    subject: 'A small shelf to start with',
    html: renderEmailFrame({
      instanceName,
      baseUrl,
      kicker: 'A first shelf',
      preheader: intro,
      bodyHtml: `
        <h1>${escapeEmailHtml(greeting)}</h1>
        <p>${intro}</p>
        ${storyList(stories)}
        ${doorway(url, 'Pick two or three feeds')}`,
      unsubscribeUrl: opts.unsubscribeUrl,
      unsubscribeLabel: 'Skip orientation notes',
    }),
    text: [greeting, intro, ...stories.map(row => row.text), `Pick two or three feeds → ${url}`].filter(Boolean).join('\n\n'),
  };
}

export function renderDay10CadenceEmailHtml(opts: {
  instanceName: string;
  baseUrl: string;
  recipientName: string;
  feedCount: number;
  unsubscribeUrl?: string;
}): { subject: string; html: string; text: string } {
  const { baseUrl, instanceName } = letterBranding(opts);
  const greeting = `Hi ${opts.recipientName},`;
  const intro = "This is the last orientation note you'll get from us. One tip before we go.";
  const tip = 'If a favorite site publishes more than you want to read each day, keep it for Sunday. Its posts will go into your weekly digest and stay out of Today.';
  const instructions = 'Beside the feed, open Preview & cadence. Under Delivery cadence, choose Sunday digest, then Save changes.';
  const url = `${baseUrl}/read`;
  return {
    subject: 'Saving a busy feed for Sunday',
    html: renderEmailFrame({
      instanceName,
      baseUrl,
      kicker: 'A final note',
      preheader: 'Keep a favorite site in your weekly digest and out of Today.',
      bodyHtml: `
        <h1>${escapeEmailHtml(greeting)}</h1>
        <p>${intro}</p>
        <p>${tip}</p>
        <div class="rule-box">${escapeEmailHtml(instructions)}</div>
        ${doorway(url, 'Open my reading list')}`,
      unsubscribeUrl: opts.unsubscribeUrl,
      unsubscribeLabel: 'Turn off orientation emails',
    }),
    text: [greeting, intro, tip, instructions, `Open my reading list → ${url}`].join('\n\n'),
  };
}

export function renderActivityPullEmailHtml(opts: {
  instanceName: string;
  baseUrl: string;
  recipientName: string;
  items: ActivityEmailItem[];
  unsubscribeUrl?: string;
}): { subject: string; html: string; text: string } {
  const { baseUrl, instanceName } = letterBranding(opts);
  const rows = opts.items.map((item) => {
    const url = `${baseUrl}/article/${encodeURIComponent(item.articleId)}?comment=${encodeURIComponent(item.commentId)}`;
    const verb = item.kind === 'mention' ? 'mentioned you'
      : item.kind === 'comment_reply' ? 'replied to you'
      : item.kind === 'comment_thread_reply' ? 'replied in the thread'
      : 'commented on your share';
    const byline = `${item.actorName} ${verb}`;
    const quote = item.quote?.trim();
    return {
      byline,
      html: `<div class="story-item">
        <div class="story-meta">${escapeEmailHtml(byline)}</div>
        <h2 class="story-title"><a href="${escapeEmailHtml(url)}">${escapeEmailHtml(item.articleTitle)}</a></h2>
        ${quote ? `<blockquote class="passage-quote">“${escapeEmailHtml(quote)}”</blockquote>` : ''}
        <div class="story-quote">${escapeEmailHtml(item.excerpt)}</div>
        <a class="story-link" href="${escapeEmailHtml(url)}">Reply in thread →</a>
      </div>`,
      text: [byline, item.articleTitle, quote && `“${quote}”`, item.excerpt, `Reply in thread → ${url}`].filter(Boolean).join('\n'),
    };
  });
  const first = opts.items[0];
  return {
    subject: rows.length === 1 && first
      ? `${rows[0].byline} · ${first.articleTitle.slice(0, 60)}`
      : `Notes from the margins · ${instanceName}`,
    html: renderEmailFrame({
      instanceName,
      baseUrl,
      kicker: 'Conversation',
      preheader: first ? `${first.actorName}: ${first.excerpt.slice(0, 90)}` : 'Notes from the margins',
      bodyHtml: `<h1>From the margins</h1>${rows.map(row => row.html).join('')}`,
      unsubscribeUrl: opts.unsubscribeUrl,
      unsubscribeLabel: 'Turn off conversation emails',
    }),
    text: rows.map(row => row.text).join('\n\n'),
  };
}

async function fetchRecentSharesForEmail(excludeUserId?: string): Promise<LifecycleShareSnippet[]> {
  const shares = await prisma.share.findMany({
    where: {
      ...(excludeUserId ? { userId: { not: excludeUserId } } : {}),
      user: { suspended: false },
    },
    orderBy: { createdAt: 'desc' },
    take: 4,
    include: {
      user: { select: { username: true, displayName: true } },
      article: { select: { id: true, title: true, feed: { select: { title: true } } } },
    },
  });
  return shares.map((s) => ({
    articleId: s.article.id,
    title: s.article.title,
    feedTitle: s.article.feed.title,
    sharerName: s.user.displayName || s.user.username,
    note: s.note,
  }));
}

export async function triggerWelcomeEmailForNewUser(userId: string): Promise<boolean> {
  if (env.DEMO_MODE) return false;
  if (!(await isEmailConfigured())) return false;
  const flags = await getEmailFeatureFlags();
  if (!flags.onboardingEnabled) return false;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      emailOnboarding: true,
      onboardingStepSent: true,
    },
  });
  if (!user || !user.email || !user.emailOnboarding || user.onboardingStepSent >= 1) return false;

  const [{ instanceName, baseUrl }, recentShares] = await Promise.all([
    getInstanceBranding(),
    fetchRecentSharesForEmail(user.id),
  ]);
  const unsubscribeUrl = buildUnsubscribeUrl(baseUrl, user.id, 'onboarding');
  const rendered = renderWelcomeEmailHtml({
    instanceName,
    baseUrl,
    recipientName: user.displayName || user.username,
    recentShares,
    unsubscribeUrl,
  });

  const sent = await sendEmail({
    to: user.email,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    headers: unsubscribeHeaders(unsubscribeUrl),
  });
  if (sent) {
    await prisma.user.update({
      where: { id: user.id },
      data: { onboardingStepSent: 1, onboardingLastEmailAt: new Date() },
    });
  }
  return sent;
}

export async function runOnboardingDripTick(): Promise<{ sent: number; skipped: number }> {
  if (env.DEMO_MODE) return { sent: 0, skipped: 0 };
  if (!(await isEmailConfigured())) return { sent: 0, skipped: 0 };
  const flags = await getEmailFeatureFlags();
  if (!flags.onboardingEnabled) return { sent: 0, skipped: 0 };

  const enabledAt = flags.onboardingEnabledAt ? new Date(flags.onboardingEnabledAt) : new Date();
  const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const minCreatedAt = enabledAt > fourteenDaysAgo ? enabledAt : fourteenDaysAgo;

  const candidates = await prisma.user.findMany({
    where: {
      suspended: false,
      emailOnboarding: true,
      onboardingStepSent: { lt: 3 },
      createdAt: { gte: minCreatedAt },
    },
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      createdAt: true,
      onboardingStepSent: true,
      onboardingLastEmailAt: true,
      _count: { select: { subscriptions: true, readArticles: true, shares: true, comments: true } },
    },
  });

  const { instanceName, baseUrl } = await getInstanceBranding();
  const recentShares = await fetchRecentSharesForEmail();
  const now = Date.now();
  let sent = 0;
  let skipped = 0;

  for (const user of candidates) {
    if (!user.email) {
      skipped++;
      continue;
    }
    const ageDays = (now - user.createdAt.getTime()) / (24 * 60 * 60 * 1000);
    const unsubscribeUrl = buildUnsubscribeUrl(baseUrl, user.id, 'onboarding');

    if (user.onboardingStepSent < 2 && ageDays >= 3 && ageDays < 10) {
      const alreadyActive =
        user._count.subscriptions > 0 || user._count.readArticles > 0 || user._count.shares >= 1;
      if (alreadyActive) {
        await prisma.user.update({ where: { id: user.id }, data: { onboardingStepSent: 2 } });
        skipped++;
        continue;
      }
      const rendered = renderDay3NudgeEmailHtml({
        instanceName,
        baseUrl,
        recipientName: user.displayName || user.username,
        recentShares,
        unsubscribeUrl,
      });
      const ok = await sendEmail({
        to: user.email,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        headers: unsubscribeHeaders(unsubscribeUrl),
      });
      if (ok) {
        await prisma.user.update({
          where: { id: user.id },
          data: { onboardingStepSent: 2, onboardingLastEmailAt: new Date() },
        });
        sent++;
      }
    } else if (ageDays >= 10) {
      const rendered = renderDay10CadenceEmailHtml({
        instanceName,
        baseUrl,
        recipientName: user.displayName || user.username,
        feedCount: user._count.subscriptions,
        unsubscribeUrl,
      });
      const ok = await sendEmail({
        to: user.email,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        headers: unsubscribeHeaders(unsubscribeUrl),
      });
      if (ok) {
        await prisma.user.update({
          where: { id: user.id },
          data: { onboardingStepSent: 3, onboardingLastEmailAt: new Date() },
        });
        sent++;
      }
    }
  }
  return { sent, skipped };
}

// Per-member activity notification frequency:
// - 'immediate': short 3s debounce so rapid edits don't double-fire
// - 'batched' (default): calm 15-minute batch collapsing rapid back-and-forth into 1 note
// - 'daily': skipped from live queue; sent once a day via runDailyActivityEmailRollup()
// - 'off': never emailed
export type ActivityEmailFrequency = 'immediate' | 'batched' | 'daily' | 'off';

const ACTIVITY_IMMEDIATE_MS = 3 * 1000;
const ACTIVITY_BATCH_MS = 15 * 60 * 1000;
const THREAD_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const pendingActivityBatches = new Map<
  string,
  { items: ActivityEmailItem[]; timer: NodeJS.Timeout }
>();

// Door-knock latch: once we email a member about a thread/share, stay quiet on
// that same thread until they visit/read/reply again or 24 hours pass.
// Explicit @mentions always break through the latch.
const threadEmailLatches = new Map<string, number>();

function getActivityDelayMs(freq: ActivityEmailFrequency): number {
  const override = freq === 'immediate'
    ? Number(process.env.ACTIVITY_EMAIL_IMMEDIATE_MS)
    : Number(process.env.ACTIVITY_EMAIL_BATCH_MS);
  if (Number.isFinite(override) && override > 0) return override;
  return freq === 'immediate' ? ACTIVITY_IMMEDIATE_MS : ACTIVITY_BATCH_MS;
}

function getThreadCooldownMs(): number {
  const override = Number(process.env.ACTIVITY_THREAD_COOLDOWN_MS);
  if (Number.isFinite(override) && override > 0) return override;
  return THREAD_COOLDOWN_MS;
}

function latchKey(userId: string, articleId: string, threadKey?: string): string {
  return `${userId}:${articleId}:${threadKey || articleId}`;
}

export function isThreadEmailLatched(userId: string, articleId: string, threadKey?: string): boolean {
  const key = latchKey(userId, articleId, threadKey);
  const ts = threadEmailLatches.get(key);
  if (ts === undefined) return false;
  if (Date.now() - ts >= getThreadCooldownMs()) {
    threadEmailLatches.delete(key);
    return false;
  }
  return true;
}

function latchThreadEmail(userId: string, articleId: string, threadKey?: string): void {
  if (threadEmailLatches.size > 2000) {
    const cutoff = Date.now() - getThreadCooldownMs();
    for (const [k, ts] of threadEmailLatches) {
      if (ts < cutoff) threadEmailLatches.delete(k);
    }
  }
  threadEmailLatches.set(latchKey(userId, articleId, threadKey), Date.now());
}

export function resetArticleEmailCooldown(userId: string, articleId: string): void {
  const prefix = `${userId}:${articleId}:`;
  for (const key of threadEmailLatches.keys()) {
    if (key.startsWith(prefix)) threadEmailLatches.delete(key);
  }
}

export function resetAllEmailCooldownsForUser(userId: string): void {
  const prefix = `${userId}:`;
  for (const key of threadEmailLatches.keys()) {
    if (key.startsWith(prefix)) threadEmailLatches.delete(key);
  }
}

export function resolveActivityFrequency(user: {
  emailActivityNotifications?: boolean | null;
  emailActivityFrequency?: string | null;
}): ActivityEmailFrequency {
  if (user.emailActivityNotifications === false) return 'off';
  const raw = (user.emailActivityFrequency || 'batched').toLowerCase();
  if (raw === 'immediate' || raw === 'batched' || raw === 'daily' || raw === 'off') {
    return raw;
  }
  return 'batched';
}

export function queueActivityEmailNotification(
  recipientUserId: string,
  item: ActivityEmailItem
): void {
  if (env.DEMO_MODE) return;
  void enqueueWithFrequency(recipientUserId, item);
}

async function enqueueWithFrequency(
  recipientUserId: string,
  item: ActivityEmailItem
): Promise<void> {
  try {
    // One calm nudge per thread until the member returns (mentions always bypass).
    if (item.kind !== 'mention' && isThreadEmailLatched(recipientUserId, item.articleId, item.threadKey)) {
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: recipientUserId },
      select: {
        suspended: true,
        email: true,
        emailActivityNotifications: true,
        emailActivityFrequency: true,
      },
    });
    if (!user || user.suspended || !user.email) return;
    const freq = resolveActivityFrequency(user);
    if (freq === 'off' || freq === 'daily') return;

    const delayMs = getActivityDelayMs(freq);
    const existing = pendingActivityBatches.get(recipientUserId);
    if (existing) {
      if (!existing.items.some((x) => x.commentId === item.commentId)) {
        existing.items.push(item);
      }
      return;
    }
    const timer = setTimeout(() => {
      void flushActivityBatch(recipientUserId);
    }, delayMs);
    timer.unref?.();
    pendingActivityBatches.set(recipientUserId, { items: [item], timer });
  } catch (err) {
    console.error('Activity email enqueue failed:', err);
  }
}

export async function flushActivityBatch(recipientUserId: string): Promise<boolean> {
  const entry = pendingActivityBatches.get(recipientUserId);
  if (!entry) return false;
  pendingActivityBatches.delete(recipientUserId);
  clearTimeout(entry.timer);

  try {
    if (!(await isEmailConfigured())) return false;
    const flags = await getEmailFeatureFlags();
    if (!flags.activityNotificationsEnabled) return false;

    const user = await prisma.user.findUnique({
      where: { id: recipientUserId },
      select: {
        id: true,
        email: true,
        username: true,
        displayName: true,
        suspended: true,
        emailActivityNotifications: true,
        emailActivityFrequency: true,
      },
    });
    if (!user || user.suspended || !user.email) return false;
    const freq = resolveActivityFrequency(user);
    if (freq === 'off' || freq === 'daily') return false;

    // Filter out items the member already read in-app, deleted comments, unfollowed threads,
    // or threads already nudged during the cooldown window (mentions always bypass cooldown).
    const commentIds = Array.from(new Set(entry.items.map((x) => x.commentId)));
    const replyArticleIds = Array.from(
      new Set(
        entry.items
          .filter((x) => x.kind === 'comment_reply' || x.kind === 'comment_thread_reply')
          .map((x) => x.articleId)
      )
    );

    const [existingComments, matchingNotifications, activeSubs] = await Promise.all([
      prisma.comment.findMany({
        where: { id: { in: commentIds } },
        select: { id: true },
      }),
      prisma.notification.findMany({
        where: {
          userId: user.id,
          commentId: { in: commentIds },
        },
        select: { id: true, commentId: true, read: true },
      }),
      replyArticleIds.length > 0
        ? prisma.articleSubscription.findMany({
            where: { userId: user.id, articleId: { in: replyArticleIds } },
            select: { articleId: true },
          })
        : Promise.resolve([]),
    ]);

    const liveCommentIds = new Set(existingComments.map((c) => c.id));
    const subscribedArticleIds = new Set(activeSubs.map((s) => s.articleId));
    const notifById = new Map(matchingNotifications.map((n) => [n.id, n]));
    const notifsByCommentId = new Map<string, Array<{ id: string; read: boolean }>>();
    for (const n of matchingNotifications) {
      if (!n.commentId) continue;
      const list = notifsByCommentId.get(n.commentId) ?? [];
      list.push({ id: n.id, read: n.read });
      notifsByCommentId.set(n.commentId, list);
    }

    const seenCommentIds = new Set<string>();
    const eligibleItems: ActivityEmailItem[] = [];
    for (const item of entry.items) {
      if (seenCommentIds.has(item.commentId)) continue;
      seenCommentIds.add(item.commentId);

      // Skip if the comment was deleted before the batch flushed
      if (!liveCommentIds.has(item.commentId)) continue;

      // Skip if the member already read this notification in-app during the batch wait
      if (item.notificationId) {
        const exact = notifById.get(item.notificationId);
        if (exact?.read) continue;
      } else {
        const list = notifsByCommentId.get(item.commentId);
        if (list && list.length > 0 && list.every((n) => n.read)) continue;
      }

      // Respect the existing article toolbar Following/unfollow toggle for thread replies
      if (
        (item.kind === 'comment_reply' || item.kind === 'comment_thread_reply') &&
        !subscribedArticleIds.has(item.articleId)
      ) {
        continue;
      }

      // Door-knock latch: skip non-mention items if this thread was already nudged
      if (item.kind !== 'mention' && isThreadEmailLatched(user.id, item.articleId, item.threadKey)) {
        continue;
      }

      eligibleItems.push(item);
    }

    if (eligibleItems.length === 0) return false;

    const { instanceName, baseUrl } = await getInstanceBranding();
    const unsubscribeUrl = buildUnsubscribeUrl(baseUrl, user.id, 'activity');
    const rendered = renderActivityPullEmailHtml({
      instanceName,
      baseUrl,
      recipientName: user.displayName || user.username,
      items: eligibleItems,
      unsubscribeUrl,
    });
    const sent = await sendEmail({
      to: user.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      headers: unsubscribeHeaders(unsubscribeUrl),
    });
    if (sent) {
      for (const item of eligibleItems) {
        if (item.kind !== 'mention') {
          latchThreadEmail(user.id, item.articleId, item.threadKey);
        }
      }
      await prisma.user.update({
        where: { id: user.id },
        data: { lastActivityEmailAt: new Date() },
      }).catch(() => undefined);
    }
    return sent;
  } catch (err) {
    console.error('Activity email flush failed:', err);
    return false;
  }
}

/**
 * Sends one calm daily summary of @mentions, replies, and comments on shares
 * for members who selected emailActivityFrequency === 'daily'.
 * Uses DB notifications + lastActivityEmailAt so it survives container restarts.
 */
export async function runDailyActivityEmailRollup(): Promise<{ sent: number; skipped: number }> {
  if (env.DEMO_MODE) return { sent: 0, skipped: 0 };
  if (!(await isEmailConfigured())) return { sent: 0, skipped: 0 };
  const flags = await getEmailFeatureFlags();
  if (!flags.activityNotificationsEnabled) return { sent: 0, skipped: 0 };

  const dailyUsers = await prisma.user.findMany({
    where: {
      suspended: false,
      emailActivityNotifications: true,
      emailActivityFrequency: 'daily',
    },
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      lastActivityEmailAt: true,
    },
  });

  if (dailyUsers.length === 0) return { sent: 0, skipped: 0 };
  const { instanceName, baseUrl } = await getInstanceBranding();
  const now = new Date();
  let sent = 0;
  let skipped = 0;

  for (const user of dailyUsers) {
    if (!user.email) {
      skipped++;
      continue;
    }
    const since = user.lastActivityEmailAt && user.lastActivityEmailAt > new Date(now.getTime() - 48 * 3600 * 1000)
      ? user.lastActivityEmailAt
      : new Date(now.getTime() - 24 * 3600 * 1000);

    const notifications = await prisma.notification.findMany({
      where: {
        userId: user.id,
        read: false,
        type: { in: ['comment_mention', 'comment_reply', 'comment_thread_reply', 'comment_on_share'] },
        createdAt: { gt: since },
        commentId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      take: 12,
      include: {
        fromUser: { select: { username: true, displayName: true } },
        comment: {
          select: {
            id: true,
            content: true,
            quote: true,
            article: { select: { id: true, title: true } },
          },
        },
      },
    });

    const replyArticleIds = Array.from(
      new Set(
        notifications
          .filter((n) => (n.type === 'comment_reply' || n.type === 'comment_thread_reply') && n.comment)
          .map((n) => n.comment!.article.id)
      )
    );
    const activeSubs = replyArticleIds.length > 0
      ? await prisma.articleSubscription.findMany({
          where: { userId: user.id, articleId: { in: replyArticleIds } },
          select: { articleId: true },
        })
      : [];
    const subscribedArticleIds = new Set(activeSubs.map((s) => s.articleId));

    const seenCommentIds = new Set<string>();
    const items: ActivityEmailItem[] = [];
    for (const notif of notifications) {
      if (!notif.comment || seenCommentIds.has(notif.comment.id)) continue;
      if (
        (notif.type === 'comment_reply' || notif.type === 'comment_thread_reply') &&
        !subscribedArticleIds.has(notif.comment.article.id)
      ) {
        continue;
      }
      seenCommentIds.add(notif.comment.id);
      const kind: ActivityEmailItem['kind'] =
        notif.type === 'comment_mention'
          ? 'mention'
          : notif.type === 'comment_reply'
            ? 'comment_reply'
            : notif.type === 'comment_thread_reply'
              ? 'comment_thread_reply'
              : 'comment_on_share';
      items.push({
        kind,
        actorName: notif.fromUser.displayName || notif.fromUser.username,
        articleId: notif.comment.article.id,
        articleTitle: notif.comment.article.title,
        commentId: notif.comment.id,
        excerpt: notif.comment.content.slice(0, 240),
        quote: notif.comment.quote,
        notificationId: notif.id,
      });
    }

    if (items.length === 0) {
      skipped++;
      continue;
    }

    const unsubscribeUrl = buildUnsubscribeUrl(baseUrl, user.id, 'activity');
    const rendered = renderActivityPullEmailHtml({
      instanceName,
      baseUrl,
      recipientName: user.displayName || user.username,
      items,
      unsubscribeUrl,
    });
    const ok = await sendEmail({
      to: user.email,
      subject: items.length === 1 ? rendered.subject : `Today from the margins · ${instanceName}`,
      html: rendered.html,
      text: rendered.text,
      headers: unsubscribeHeaders(unsubscribeUrl),
    });
    if (ok) {
      await prisma.user.update({
        where: { id: user.id },
        data: { lastActivityEmailAt: now },
      }).catch(() => undefined);
      sent++;
    } else {
      skipped++;
    }
  }

  return { sent, skipped };
}

let dripTask: ScheduledTask | null = null;
let dailyActivityTask: ScheduledTask | null = null;

export function startOnboardingDripScheduler(): void {
  if (env.DEMO_MODE) return;
  stopOnboardingDripScheduler();
  dripTask = cron.schedule('15 * * * *', () => {
    void runOnboardingDripTick().catch((err) => {
      console.error('Onboarding drip tick failed:', err);
    });
  });
  // Daily morning rollup (13:30 UTC ≈ 8:30 AM EST / 9:30 AM EDT) for members who choose 'daily'
  dailyActivityTask = cron.schedule('30 13 * * *', () => {
    void runDailyActivityEmailRollup().catch((err) => {
      console.error('Daily activity email rollup failed:', err);
    });
  });
}

export function stopOnboardingDripScheduler(): void {
  if (dripTask) {
    dripTask.stop();
    dripTask = null;
  }
  if (dailyActivityTask) {
    dailyActivityTask.stop();
    dailyActivityTask = null;
  }
  for (const [, entry] of pendingActivityBatches) {
    clearTimeout(entry.timer);
  }
  pendingActivityBatches.clear();
}
