import { prisma } from '../config/database';
import { callLlmJson, LlmModel } from './llmService';

/**
 * Reading Recap — Inkwell-style add-on to the weekly digest.
 *
 * Surfaces articles that aged out of the active feed unread during the week,
 * grouped by source. The LLM writes a one-sentence blurb per feed describing
 * what you missed.
 */

export interface RecapPick {
  id: string;
  title: string;
  url: string;
  excerpt?: string;
}

export interface RecapItem {
  feedId: string;
  feedTitle: string;
  feedSiteUrl: string | null;
  unreadCount: number;
  picks: RecapPick[];
  blurb: string;
  topics: string[];
}

const MAX_FEEDS_IN_RECAP = 8;
const PICKS_PER_FEED = 3;

/**
 * Build the Reading Recap for a single user covering [startDate, endDate].
 * Returns up to MAX_FEEDS_IN_RECAP feed groups, sorted by unread count desc.
 */
export async function generateRecapForUser(
  userId: string,
  startDate: Date,
  endDate: Date
): Promise<RecapItem[]> {
  const subscriptions = await prisma.subscription.findMany({
    where: { userId },
    select: { feedId: true },
  });
  if (subscriptions.length === 0) return [];

  const feedIds = subscriptions.map((s) => s.feedId);

  // Articles archived in the recap window, in feeds the user is subscribed to,
  // that the user has not read.
  const articles = await prisma.article.findMany({
    where: {
      feedId: { in: feedIds },
      archivedAt: { gte: startDate, lte: endDate },
      readArticles: { none: { userId } },
    },
    select: {
      id: true,
      title: true,
      url: true,
      excerpt: true,
      content: true,
      publishedAt: true,
      feedId: true,
      feed: { select: { id: true, title: true, siteUrl: true } },
    },
    orderBy: { publishedAt: 'desc' },
    take: 500,
  });

  if (articles.length === 0) return [];

  // Group by feed
  const byFeed = new Map<string, {
    feed: { id: string; title: string; siteUrl: string | null };
    articles: typeof articles;
  }>();
  for (const a of articles) {
    const existing = byFeed.get(a.feedId);
    if (existing) {
      existing.articles.push(a);
    } else {
      byFeed.set(a.feedId, { feed: a.feed, articles: [a] });
    }
  }

  // Sort feeds by unread count desc and take the top N.
  const sorted = Array.from(byFeed.values())
    .sort((a, b) => b.articles.length - a.articles.length)
    .slice(0, MAX_FEEDS_IN_RECAP);

  const items: RecapItem[] = [];
  for (const group of sorted) {
    const picks: RecapPick[] = group.articles.slice(0, PICKS_PER_FEED).map((a) => ({
      id: a.id,
      title: a.title,
      url: a.url,
      excerpt: a.excerpt || undefined,
    }));

    let blurb = '';
    let topics: string[] = [];
    try {
      const result = await summarizeFeedWeek(group.feed.title, group.articles.map((a) => ({
        title: a.title,
        excerpt: a.excerpt || stripHtmlExcerpt(a.content),
      })));
      blurb = result.blurb;
      topics = result.topics;
    } catch (err) {
      console.error(`Recap blurb failed for feed ${group.feed.title}:`, err);
      blurb = `${group.articles.length} unread post${group.articles.length === 1 ? '' : 's'} from ${group.feed.title} this week.`;
    }

    items.push({
      feedId: group.feed.id,
      feedTitle: group.feed.title,
      feedSiteUrl: group.feed.siteUrl,
      unreadCount: group.articles.length,
      picks,
      blurb,
      topics,
    });
  }

  return items;
}

async function summarizeFeedWeek(
  feedTitle: string,
  articles: Array<{ title: string; excerpt?: string }>
): Promise<{ blurb: string; topics: string[] }> {
  const titles = articles.slice(0, 12).map((a, i) => {
    const snippet = (a.excerpt || '').replace(/\s+/g, ' ').slice(0, 200);
    return `${i + 1}. ${a.title}${snippet ? ` — ${snippet}` : ''}`;
  }).join('\n');

  const prompt = `Source: ${feedTitle}
Articles from this week:
${titles}

Return JSON with two keys:
- "blurb": ONE sentence (max 25 words) describing what this source covered this week. Be specific about topics, not generic. Do not address the reader. Do not start with "${feedTitle}".
- "topics": array of 3-5 short topic tags (1-3 words each, lowercase, no leading "the") that describe what this source has been focused on. Example: ["ai criticism", "open source", "labor"]

Return ONLY the JSON object, no preamble.`;

  const result = await callLlmJson<{ blurb?: string; topics?: string[] }>({
    model: LlmModel.Recap,
    systemPrompt: 'You write terse, specific summaries of a week of blog posts and tag them with concise topics. Always return valid JSON, no preamble or markdown fences.',
    prompt,
    timeoutMs: 60_000,
  });
  const blurb = (result.blurb || '').trim().replace(/^"|"$/g, '');
  const topics = Array.isArray(result.topics)
    ? result.topics.map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 5)
    : [];
  return { blurb, topics };
}

function stripHtmlExcerpt(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

/**
 * Render the recap as markdown for inclusion in digest content / email.
 */
export function recapToMarkdown(items: RecapItem[]): string {
  if (items.length === 0) return '';
  const lines: string[] = [];
  lines.push('## 📦 Reading Recap');
  lines.push('');
  lines.push('*Posts that faded out of your feed this week without being read. No pressure to catch up — just here in case something catches your eye.*');
  lines.push('');
  for (const item of items) {
    const feedLink = item.feedSiteUrl ? `[${item.feedTitle}](${item.feedSiteUrl})` : item.feedTitle;
    lines.push(`### ${feedLink} · ${item.unreadCount} unread`);
    lines.push('');
    if (item.topics.length > 0) {
      lines.push(`*${item.topics.map((t) => `\`${t}\``).join(' · ')}*`);
      lines.push('');
    }
    lines.push(item.blurb);
    lines.push('');
    for (const pick of item.picks) {
      lines.push(`- [${pick.title}](${pick.url})`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
