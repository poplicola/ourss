/**
 * Sunday "On the Table" weekly community digest email (Track 3 owned).
 *
 * Works cleanly with Resend ONLY (no OpenAI required!) and enriches with personal
 * reading stats if available. Respects Admin → Integrations toggle and per-user
 * emailDigests preference; cleanly no-ops when Resend or the toggle is off.
 */

import cron, { type ScheduledTask } from 'node-cron';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { getEmailFeatureFlags, isEmailConfigured } from './settingsService';
import { getInstanceBranding, sendEmail } from './emailService';
import { excludedUsers } from './moderationService';
import {
  buildUnsubscribeUrl,
  escapeEmailHtml,
  renderEmailFrame,
  safeEmailHref,
} from './emailLayout';

export interface TableDigestShareItem {
  kind?: 'share' | 'comment';
  shareId: string | null;
  leadCommentId?: string | null;
  latestCommentId?: string | null;
  articleId: string;
  title: string;
  feedTitle: string;
  sharerName: string;
  sharerUsername: string;
  note: string | null;
  quote?: string | null;
  commentCount: number;
  latestCommenter: string | null;
  latestCommentExcerpt: string | null;
  createdAt: string;
}

export interface TableDigestData {
  instanceName: string;
  baseUrl: string;
  recipientName: string;
  weekLabel: string;
  shares: TableDigestShareItem[];
  activeDiscussions: TableDigestShareItem[];
  personalReadCount: number;
  personalDigestSummary: string | null;
  unsubscribeUrl?: string;
}

function truncateExcerpt(text: string, maxLen: number): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).replace(/\s+\S*$/, '').replace(/[.,;:]+$/, '')}…`;
}

export function renderTableDigestEmail(data: TableDigestData): {
  subject: string;
  html: string;
  text: string;
} {
  const baseUrl = data.baseUrl.replace(/\/+$/, '');
  const instanceName = data.instanceName.trim().replace(/\bourss\b/gi, 'ourss') || 'ourss';
  const name = data.recipientName.trim();
  const greeting = name ? `Good morning, ${name}.` : 'Good morning.';
  const count = data.shares.length;
  const intro = count
    ? 'Here’s what friends shared and talked about this week.'
    : 'It was a quiet week at the table.';
  const serif = "Georgia, 'Times New Roman', serif";
  const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const textLines = [
    `On the table · ${instanceName} · ${data.weekLabel}`,
    '',
    greeting,
    '',
    intro,
    '',
  ];

  const sharesHtml = data.shares.map((item, index) => {
    const number = String(index + 1).padStart(2, '0');
    const isComment = item.kind === 'comment';
    const targetCommentId = item.latestCommentId || item.leadCommentId || null;
    const baseArticleUrl = `${baseUrl}/article/${encodeURIComponent(item.articleId)}`;
    const commentUrl = targetCommentId
      ? `${baseArticleUrl}?comment=${encodeURIComponent(targetCommentId)}`
      : baseArticleUrl;
    const articleUrl = isComment ? commentUrl : baseArticleUrl;
    const href = escapeEmailHtml(articleUrl);
    const discussionHref = escapeEmailHtml(item.commentCount > 0 ? commentUrl : baseArticleUrl);
    const sharer = item.sharerName.trim() || item.sharerUsername;
    const verb = isComment ? 'commented' : 'shared';
    const passageQuote = isComment && item.quote?.trim()
      ? truncateExcerpt(item.quote, 220)
      : '';
    const note = item.note?.trim();
    const hasComments = item.commentCount > 0;
    const commenter = hasComments && item.latestCommenter?.trim();
    const excerpt = hasComments && item.latestCommentExcerpt?.trim();
    const discussion = hasComments
      ? `${item.commentCount} comment${item.commentCount === 1 ? '' : 's'}`
      : 'Leave a note';
    const reply = commenter ? `Latest from ${commenter}` : 'Latest comment';

    textLines.push(
      `${number}  ${item.title}`,
      `${isComment ? 'Commented' : 'Shared'} by ${sharer} · ${item.feedTitle}`,
      ...(passageQuote ? ['', `  “${passageQuote}”`] : []),
      ...(note ? ['', passageQuote ? `  ${note}` : `  “${note}”`] : []),
      ...(excerpt || commenter ? ['', `${reply}${excerpt ? ` — “${excerpt}”` : ''}`] : []),
      `${discussion} → ${item.commentCount > 0 ? commentUrl : baseArticleUrl}`,
      '',
    );

    const noteHtml = passageQuote
      ? `<blockquote class="quote-note" style="margin: 16px 0 10px; padding: 0 0 0 16px; background-color: transparent; border-left: 1px solid #0A6654; font: italic 17px/1.5 ${serif};">&ldquo;${escapeEmailHtml(passageQuote)}&rdquo;</blockquote>${note ? `<p style="margin: 0 0 12px; font-size: 15px; line-height: 1.55;">${escapeEmailHtml(note)}</p>` : ''}`
      : note
        ? `<blockquote class="quote-note" style="margin: 16px 0; padding: 0 0 0 16px; background-color: transparent; border-left: 1px solid #0A6654; font: italic 18px/1.5 ${serif};">&ldquo;${escapeEmailHtml(note)}&rdquo;</blockquote>`
        : '';

    return `
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
        class="table-rule" style="table-layout: fixed; border-collapse: collapse; border-top: 1px solid #D9D9D3;">
        <tr>
          <td valign="top" width="36" class="table-number" style="width: 36px; padding: 25px 0 0; font: bold 14px/20px ${mono}; font-variant-numeric: tabular-nums; letter-spacing: 0.06em; color: #0A6654;">${number}</td>
          <td valign="top" style="padding: 24px 0 28px; overflow-wrap: anywhere; word-wrap: break-word;">
            <div style="font-size: 14px; line-height: 20px;">
              <strong>${escapeEmailHtml(sharer)}</strong>
              <span class="muted-note"> ${verb}</span>
              <span class="kicker" style="letter-spacing: 0.04em;"> &middot; ${escapeEmailHtml(item.feedTitle)}</span>
            </div>
            <h2 style="margin: 8px 0 12px; font: normal 24px/1.22 ${serif}; letter-spacing: -0.015em;">
              <a class="table-title" href="${href}" style="color: inherit; text-decoration: none;">${escapeEmailHtml(item.title)}</a>
            </h2>
            ${noteHtml}
            ${excerpt || commenter ? `<p class="muted-note" style="margin: 14px 0 5px; font-size: 14px; line-height: 1.55; color: #4A4D56;"><strong>${escapeEmailHtml(reply)}</strong>${excerpt ? ` &mdash; &ldquo;${escapeEmailHtml(excerpt)}&rdquo;` : ''}</p>` : ''}
            <a href="${discussionHref}" style="font-size: 14px; line-height: 22px;">${discussion} &rarr;</a>
          </td>
        </tr>
      </table>`;
  }).join('');

  const summary = data.personalDigestSummary?.trim();
  const reads = data.personalReadCount;
  let ledger = '';
  if (summary || reads > 0) {
    const label = reads > 0 ? `Your week · ${reads} article${reads === 1 ? '' : 's'} read` : 'Your week';
    const brief = summary && summary.length > 200
      ? `${summary.slice(0, 200).replace(/\s+\S*$/, '')}…`
      : summary;
    textLines.push(label, ...(brief ? [brief] : []), `${baseUrl}/digest`, '');
    ledger = `
      <div class="quote-note" style="margin: 0 0 24px; padding: 14px 16px; border: 0; overflow-wrap: anywhere;">
        <div class="kicker" style="font-family: ${mono};">${escapeEmailHtml(label)}</div>
        ${brief ? `<p style="margin: 7px 0; font-size: 14px;">${escapeEmailHtml(brief)}</p>` : ''}
        <a href="${escapeEmailHtml(baseUrl)}/digest" style="font-size: 14px;">Open your digest &rarr;</a>
      </div>`;
  }

  const bodyHtml = `
    <style>
      @media only screen and (max-width: 600px) {
        .body-wrap h1.table-heading { font-size: 34px !important; }
      }
      @media (prefers-color-scheme: dark) {
        .body-wrap a.table-title { color: #EFEFE9 !important; }
        .table-number { color: #67D9C2 !important; }
        .table-rule { border-color: #4A4D56 !important; }
        .body-wrap blockquote.quote-note { background-color: transparent !important; border-color: #67D9C2 !important; }
      }
    </style>
    <h1 class="table-heading" style="margin: 0 0 12px; font: normal 42px/1.1 ${serif}; letter-spacing: -0.035em;">On the table</h1>
    <p style="margin: 0 0 26px;">${escapeEmailHtml(greeting)} ${intro}</p>
    ${sharesHtml}
    ${ledger}
    <div class="table-rule" style="border-top: 1px solid #D9D9D3; padding-top: 20px;">
      <a href="${escapeEmailHtml(baseUrl)}/friends" style="font-size: 15px;">See what&rsquo;s on the table &rarr;</a>
    </div>
  `;

  const lead = data.shares[0]?.title;
  const subject = lead
    ? `On the table: ${lead.slice(0, 56)}${lead.length > 56 ? '…' : ''} · ${instanceName}`
    : `Sunday table · ${instanceName}`;
  const html = renderEmailFrame({
    instanceName,
    baseUrl,
    kicker: `Sunday · ${data.weekLabel}`,
    preheader: count ? `${count} ${count === 1 ? 'piece' : 'pieces'} on the table at ${instanceName} this week.` : intro,
    bodyHtml,
    unsubscribeUrl: data.unsubscribeUrl,
    unsubscribeLabel: 'Unsubscribe from weekly emails',
  });

  textLines.push(`See what’s on the table → ${baseUrl}/friends`);
  const unsubscribe = data.unsubscribeUrl && safeEmailHref(data.unsubscribeUrl);
  if (unsubscribe) textLines.push('', `Unsubscribe from weekly emails → ${unsubscribe}`);
  return { subject, html, text: textLines.join('\n') };
}

export async function assembleTableDigestForUser(userId: string): Promise<TableDigestData | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, displayName: true, email: true },
  });
  if (!user) return null;

  const [{ instanceName, baseUrl }, excluded] = await Promise.all([
    getInstanceBranding(),
    excludedUsers(userId),
  ]);
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const visibleUserFilter = {
    userId: { notIn: excluded },
    user: { suspended: false },
  };

  // Pull both shares and comments from the last 7 days so the Sunday email
  // matches the Table feed (/api/social/conversations), where commenting on an
  // article puts it on the table even without a separate Share row.
  const [recentShares, recentComments, personalReadCount, latestDigest] = await Promise.all([
    prisma.share.findMany({
      where: { createdAt: { gte: since }, ...visibleUserFilter },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { articleId: true, createdAt: true, user: { select: { username: true } } },
    }),
    prisma.comment.findMany({
      where: { createdAt: { gte: since }, ...visibleUserFilter },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { articleId: true, createdAt: true, user: { select: { username: true } } },
    }),
    prisma.readArticle.count({
      where: { userId, readAt: { gte: since } },
    }),
    prisma.digest.findFirst({
      where: { userId, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      select: { summary: true },
    }),
  ]);

  const activityByArticle = new Map<string, { lastAt: Date; recentUsers: Set<string> }>();
  const recordActivity = (articleId: string, createdAt: Date, username: string) => {
    const existing = activityByArticle.get(articleId);
    if (!existing) {
      activityByArticle.set(articleId, { lastAt: createdAt, recentUsers: new Set([username]) });
    } else {
      if (createdAt > existing.lastAt) existing.lastAt = createdAt;
      existing.recentUsers.add(username);
    }
  };
  for (const s of recentShares) recordActivity(s.articleId, s.createdAt, s.user.username);
  for (const c of recentComments) recordActivity(c.articleId, c.createdAt, c.user.username);

  const candidateIds = Array.from(activityByArticle.entries())
    .sort((a, b) => b[1].lastAt.getTime() - a[1].lastAt.getTime())
    .slice(0, 24)
    .map(([articleId]) => articleId);

  const candidates: Array<{ item: TableDigestShareItem; lastAtMs: number; recentUsers: Set<string> }> = [];
  if (candidateIds.length > 0) {
    const [articles, shares, comments] = await Promise.all([
      prisma.article.findMany({
        where: { id: { in: candidateIds } },
        select: { id: true, title: true, feed: { select: { title: true } } },
      }),
      prisma.share.findMany({
        where: { articleId: { in: candidateIds }, ...visibleUserFilter },
        orderBy: { createdAt: 'desc' },
        include: { user: { select: { username: true, displayName: true } } },
      }),
      prisma.comment.findMany({
        where: { articleId: { in: candidateIds }, ...visibleUserFilter },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          articleId: true,
          content: true,
          quote: true,
          createdAt: true,
          user: { select: { username: true, displayName: true } },
          parent: { select: { quote: true } },
        },
      }),
    ]);

    const articleById = new Map(articles.map((a) => [a.id, a]));
    const sharesByArticle = new Map<string, typeof shares>();
    for (const s of shares) {
      const list = sharesByArticle.get(s.articleId) ?? [];
      list.push(s);
      sharesByArticle.set(s.articleId, list);
    }
    const commentsByArticle = new Map<string, typeof comments>();
    for (const c of comments) {
      const list = commentsByArticle.get(c.articleId) ?? [];
      list.push(c);
      commentsByArticle.set(c.articleId, list);
    }

    for (const articleId of candidateIds) {
      const article = articleById.get(articleId);
      const activity = activityByArticle.get(articleId);
      if (!article || !activity) continue;

      const articleShares = sharesByArticle.get(articleId) ?? [];
      const articleComments = commentsByArticle.get(articleId) ?? [];
      const share = articleShares[0];
      const firstComment = articleComments[0];
      const latestComment = articleComments[articleComments.length - 1];

      if (share) {
        candidates.push({
          lastAtMs: activity.lastAt.getTime(),
          recentUsers: activity.recentUsers,
          item: {
            kind: 'share',
            shareId: share.id,
            leadCommentId: null,
            latestCommentId: latestComment?.id ?? null,
            articleId: article.id,
            title: article.title,
            feedTitle: article.feed.title,
            sharerName: share.user.displayName || share.user.username,
            sharerUsername: share.user.username,
            note: share.note,
            quote: null,
            commentCount: articleComments.length,
            latestCommenter: latestComment
              ? latestComment.user.displayName || latestComment.user.username
              : null,
            latestCommentExcerpt: latestComment
              ? truncateExcerpt(latestComment.content, 140)
              : null,
            createdAt: activity.lastAt.toISOString(),
          },
        });
      } else if (firstComment) {
        const hasFollowUp = Boolean(latestComment && latestComment.id !== firstComment.id);
        candidates.push({
          lastAtMs: activity.lastAt.getTime(),
          recentUsers: activity.recentUsers,
          item: {
            kind: 'comment',
            shareId: null,
            leadCommentId: firstComment.id,
            latestCommentId: latestComment ? latestComment.id : firstComment.id,
            articleId: article.id,
            title: article.title,
            feedTitle: article.feed.title,
            sharerName: firstComment.user.displayName || firstComment.user.username,
            sharerUsername: firstComment.user.username,
            note: firstComment.content,
            quote: firstComment.quote ?? firstComment.parent?.quote ?? null,
            commentCount: articleComments.length,
            latestCommenter: hasFollowUp && latestComment
              ? latestComment.user.displayName || latestComment.user.username
              : null,
            latestCommentExcerpt: hasFollowUp && latestComment
              ? truncateExcerpt(latestComment.content, 140)
              : null,
            createdAt: activity.lastAt.toISOString(),
          },
        });
      }
    }
  }

  // Ensure one prolific member's shares cannot push everyone else off the
  // 6-item Table email: first pick the newest item introducing each active
  // voice this week, then fill any remaining slots by recency, and keep the
  // final list in reverse-chronological order.
  const MAX_ITEMS = 6;
  const picked = new Set<number>();
  const coveredUsers = new Set<string>();
  for (let i = 0; i < candidates.length && picked.size < MAX_ITEMS; i++) {
    const introducesVoice = Array.from(candidates[i].recentUsers).some((u) => !coveredUsers.has(u));
    if (introducesVoice) {
      picked.add(i);
      for (const u of candidates[i].recentUsers) coveredUsers.add(u);
    }
  }
  for (let i = 0; i < candidates.length && picked.size < MAX_ITEMS; i++) {
    if (!picked.has(i)) picked.add(i);
  }
  const items = Array.from(picked)
    .sort((a, b) => candidates[b].lastAtMs - candidates[a].lastAtMs)
    .map((i) => candidates[i].item);

  const weekLabel = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const activeDiscussions = items.filter((i) => i.commentCount > 0).slice(0, 3);

  return {
    instanceName,
    baseUrl,
    recipientName: user.displayName || user.username,
    weekLabel,
    shares: items,
    activeDiscussions,
    personalReadCount,
    personalDigestSummary: latestDigest?.summary ?? null,
    unsubscribeUrl: buildUnsubscribeUrl(baseUrl, user.id, 'digests'),
  };
}

export async function sendTableDigestToAllMembers(): Promise<{ sent: number; skipped: number }> {
  if (env.DEMO_MODE) return { sent: 0, skipped: 0 };
  if (!(await isEmailConfigured())) return { sent: 0, skipped: 0 };
  const flags = await getEmailFeatureFlags();
  if (!flags.tableDigestEnabled) return { sent: 0, skipped: 0 };

  const users = await prisma.user.findMany({
    where: { suspended: false },
    select: {
      id: true,
      email: true,
      digestPreferences: { select: { emailDigests: true, enabled: true } },
    },
  });

  let sent = 0;
  let skipped = 0;
  for (const user of users) {
    if (!user.email || user.digestPreferences?.emailDigests === false || user.digestPreferences?.enabled === false) {
      skipped++;
      continue;
    }
    const data = await assembleTableDigestForUser(user.id);
    if (!data || (data.shares.length === 0 && data.personalReadCount === 0 && !data.personalDigestSummary)) {
      skipped++;
      continue;
    }
    const rendered = renderTableDigestEmail(data);
    const ok = await sendEmail({
      to: user.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      ...(data.unsubscribeUrl ? { headers: { 'List-Unsubscribe': `<${data.unsubscribeUrl}>` } } : {}),
    });
    if (ok) sent++;
    else skipped++;
  }
  return { sent, skipped };
}

let tableTask: ScheduledTask | null = null;
let tableScheduleExpr: string | null = null;

export async function startTableDigestScheduler(): Promise<void> {
  if (env.DEMO_MODE) return;
  stopTableDigestScheduler();
  const flags = await getEmailFeatureFlags();
  const expr = cron.validate(flags.tableDigestSchedule) ? flags.tableDigestSchedule : '0 14 * * 0';
  tableScheduleExpr = expr;
  tableTask = cron.schedule(expr, () => {
    void sendTableDigestToAllMembers().catch((err) => {
      console.error('Table digest email run failed:', err);
    });
  });
}

export function stopTableDigestScheduler(): void {
  if (tableTask) {
    tableTask.stop();
    tableTask = null;
    tableScheduleExpr = null;
  }
}

export function getTableDigestScheduleExpr(): string | null {
  return tableScheduleExpr;
}
