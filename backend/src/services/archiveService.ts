import cron, { type ScheduledTask } from 'node-cron';
import { prisma } from '../config/database';

const ARCHIVE_AGE_DAYS = 7;
const DAILY_AT_4AM = '0 4 * * *';

let scheduledTask: ScheduledTask | null = null;

/**
 * Mark articles as archived once they pass the fade window.
 * Inkwell-style: a post is "fading" up to 7 days, then archived.
 * Archived articles are hidden from default feed views but kept for the Reading Recap and search.
 */
export async function archiveAgedArticles(): Promise<number> {
  const cutoff = new Date(Date.now() - ARCHIVE_AGE_DAYS * 24 * 60 * 60 * 1000);
  const result = await prisma.article.updateMany({
    where: {
      archivedAt: null,
      createdAt: { lt: cutoff },
    },
    data: { archivedAt: new Date() },
  });
  if (result.count > 0) {
    console.log(`📦 Archived ${result.count} article(s) older than ${ARCHIVE_AGE_DAYS} days`);
  }
  return result.count;
}

export function startArchiveScheduler(): void {
  if (scheduledTask) {
    scheduledTask.stop();
  }

  // One-time pass at startup so a freshly deployed server catches up immediately.
  archiveAgedArticles().catch((err) => {
    console.error('❌ Initial archive pass failed:', err);
  });

  scheduledTask = cron.schedule(DAILY_AT_4AM, async () => {
    try {
      await archiveAgedArticles();
    } catch (err) {
      console.error('❌ Scheduled archive pass failed:', err);
    }
  });

  console.log(`📦 Archive scheduler started (daily at 04:00, ${ARCHIVE_AGE_DAYS}-day fade window)`);
}

export function stopArchiveScheduler(): void {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
}
