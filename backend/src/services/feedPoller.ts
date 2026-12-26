import cron, { type ScheduledTask } from 'node-cron';
import { createHash } from 'node:crypto';
import { isClipFeedUrl, NOT_CLIP_FEED } from '../utils/clipFeed';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { fetchFeedConditional, FeedArticle } from './feedFetcher';

let pollingTask: ScheduledTask | null = null;

/**
 * In-memory stats for the most recent poll cycle. Read by /health.
 */
export interface PollStats {
  fetched: number;
  notModified: number;
  failed: number;
  newArticles: number;
}

const pollerState: {
  lastPollStartedAt: Date | null;
  lastPollFinishedAt: Date | null;
  lastPollStats: PollStats;
} = {
  lastPollStartedAt: null,
  lastPollFinishedAt: null,
  lastPollStats: { fetched: 0, notModified: 0, failed: 0, newArticles: 0 },
};

export function getPollerStats() {
  return {
    lastPollStartedAt: pollerState.lastPollStartedAt,
    lastPollFinishedAt: pollerState.lastPollFinishedAt,
    lastPollStats: { ...pollerState.lastPollStats },
  };
}

const BACKOFF_BASE_MS = 30 * 60 * 1000;      // 30 min
const BACKOFF_MAX_MS = 24 * 60 * 60 * 1000;  // 24 h

function backoffDelayMs(failCount: number): number {
  // failCount is already incremented when this is called: 1 → 60m, 2 → 2h, 3 → 4h ... capped at 24h
  const exponent = Math.min(failCount, 10); // guard against 2^huge
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * Math.pow(2, exponent));
}

function articleHash(article: FeedArticle): string {
  return createHash('sha1')
    .update(article.title)
    .update('\0')
    .update(article.content)
    .update('\0')
    .update(article.url)
    .update('\0')
    .update(article.imageUrl || '')
    .digest('hex');
}

/**
 * Write a feed's articles. Creates new ones; updates existing ones only when
 * the content hash changed. Returns the number of newly created articles.
 */
async function storeArticles(feedId: string, articles: FeedArticle[]): Promise<number> {
  if (articles.length === 0) return 0;

  const existing = await prisma.article.findMany({
    where: { feedId, guid: { in: articles.map(a => a.guid) } },
    select: { guid: true, contentHash: true },
  });
  const existingByGuid = new Map(existing.map(e => [e.guid, e.contentHash]));

  let created = 0;
  for (const article of articles) {
    const hash = articleHash(article);
    try {
      if (!existingByGuid.has(article.guid)) {
        await prisma.article.create({
          data: {
            feedId,
            guid: article.guid,
            title: article.title,
            content: article.content,
            excerpt: article.excerpt,
            author: article.author,
            url: article.url,
            imageUrl: article.imageUrl,
            publishedAt: article.publishedAt,
            contentHash: hash,
          },
        });
        created++;
      } else if (existingByGuid.get(article.guid) !== hash) {
        await prisma.article.update({
          where: { feedId_guid: { feedId, guid: article.guid } },
          data: {
            title: article.title,
            content: article.content,
            excerpt: article.excerpt,
            author: article.author,
            url: article.url,
            imageUrl: article.imageUrl,
            publishedAt: article.publishedAt,
            contentHash: hash,
          },
        });
      }
      // Same hash: nothing to do.
    } catch (error) {
      console.error(`Error processing article ${String(article.title)} (${article.guid}):`, error);
    }
  }
  return created;
}

type FeedOutcome = 'fetched' | 'notModified' | 'failed';

/**
 * Fetch and update a single feed. Returns the outcome and how many articles were new.
 */
async function updateFeed(feedId: string): Promise<{ outcome: FeedOutcome; newArticles: number }> {
  const feed = await prisma.feed.findUnique({ where: { id: feedId } });
  if (!feed || isClipFeedUrl(feed.url)) {
    return { outcome: 'failed', newArticles: 0 };
  }

  try {
    const result = await fetchFeedConditional(feed.url, {
      etag: feed.etag,
      lastModified: feed.lastModified,
    });

    const now = new Date();

    if (result.notModified) {
      await prisma.feed.update({
        where: { id: feed.id },
        data: {
          lastFetchedAt: now,
          lastSuccessAt: now,
          fetchError: null,
          failCount: 0,
          nextFetchAt: null,
        },
      });
      return { outcome: 'notModified', newArticles: 0 };
    }

    const { data } = result;
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        title: data.title,
        description: data.description,
        siteUrl: data.siteUrl,
        imageUrl: data.imageUrl,
        lastFetchedAt: now,
        lastSuccessAt: now,
        fetchError: null,
        etag: result.etag,
        lastModified: result.lastModified,
        failCount: 0,
        nextFetchAt: null,
      },
    });

    const newArticles = await storeArticles(feed.id, data.articles);
    return { outcome: 'fetched', newArticles };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failCount = feed.failCount + 1;
    const nextFetchAt = new Date(Date.now() + backoffDelayMs(failCount));
    console.error(`Feed fetch failed: ${String(feed.title)} (${feed.url}) — ${message}; retry after ${nextFetchAt.toISOString()}`);

    try {
      await prisma.feed.update({
        where: { id: feed.id },
        data: {
          fetchError: message,
          lastFetchedAt: new Date(),
          failCount,
          nextFetchAt,
        },
      });
    } catch (updateError) {
      console.error(`Error recording feed failure for ${feed.id}:`, updateError);
    }
    return { outcome: 'failed', newArticles: 0 };
  }
}

/**
 * Fetch all feeds that are due, with concurrency control.
 * Only feeds with at least one subscription are polled; feeds in backoff are skipped.
 */
let isPolling = false;

async function fetchAllFeeds(): Promise<void> {
  if (isPolling) {
    console.log('Feed poll cycle already in progress, skipping overlapping tick');
    return;
  }
  isPolling = true;
  const startedAt = new Date();
  pollerState.lastPollStartedAt = startedAt;

  const stats: PollStats = { fetched: 0, notModified: 0, failed: 0, newArticles: 0 };

  try {
    const feeds = await prisma.feed.findMany({
      where: {
        ...NOT_CLIP_FEED,
        subscriptions: { some: {} },
        OR: [{ nextFetchAt: null }, { nextFetchAt: { lte: startedAt } }],
      },
      select: { id: true },
    });

    const concurrency = Math.max(1, env.CONCURRENT_FEED_FETCHES);
    for (let i = 0; i < feeds.length; i += concurrency) {
      const batch = feeds.slice(i, i + concurrency);
      const results = await Promise.allSettled(batch.map(feed => updateFeed(feed.id)));
      for (const r of results) {
        if (r.status === 'fulfilled') {
          stats[r.value.outcome]++;
          stats.newArticles += r.value.newArticles;
        } else {
          stats.failed++;
          console.error('Unexpected poller error:', r.reason);
        }
      }
    }
  } finally {
    isPolling = false;
    pollerState.lastPollStats = stats;
    pollerState.lastPollFinishedAt = new Date();
    const seconds = Math.round((pollerState.lastPollFinishedAt.getTime() - startedAt.getTime()) / 1000);
    console.log(
      `Poll cycle done in ${seconds}s: ${stats.fetched} fetched, ${stats.notModified} not modified, ` +
      `${stats.failed} failed, ${stats.newArticles} new articles`
    );
  }
}

/**
 * Start the feed polling service
 */
export function startFeedPoller(): void {
  if (pollingTask) {
    console.log('Feed poller already running');
    return;
  }

  // Run immediately on start
  fetchAllFeeds().catch(console.error);

  // Schedule to run at interval (handle intervals >= 60 minutes without invalid cron syntax)
  const intervalMinutes = Math.max(1, env.FEED_POLL_INTERVAL_MINUTES);
  const cronExpression = intervalMinutes < 60
    ? `*/${intervalMinutes} * * * *`
    : `0 */${Math.min(23, Math.max(1, Math.round(intervalMinutes / 60)))} * * *`;
  pollingTask = cron.schedule(cronExpression, () => {
    fetchAllFeeds().catch(console.error);
  });

  console.log(`Feed poller started (interval: ${env.FEED_POLL_INTERVAL_MINUTES} minutes)`);
}

/**
 * Stop the feed polling service
 */
export function stopFeedPoller(): void {
  if (pollingTask) {
    pollingTask.stop();
    pollingTask = null;
    console.log('Feed poller stopped');
  }
}
