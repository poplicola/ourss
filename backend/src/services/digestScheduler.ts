import cron, { type ScheduledTask } from 'node-cron';
import { env } from '../config/env';
import { generateWeeklyDigests } from './digestService';

let scheduledTask: ScheduledTask | null = null;
let isGenerating = false;

/**
 * Start the digest scheduler
 */
export function startDigestScheduler(): void {
  if (!env.DIGEST_ENABLED) {
    console.log('📊 Digest scheduler is disabled');
    return;
  }

  // Stop existing task if running
  if (scheduledTask) {
    scheduledTask.stop();
  }

  const schedule = env.DIGEST_SCHEDULE;

  // Validate cron expression
  if (!cron.validate(schedule)) {
    console.error(`❌ Invalid digest schedule cron expression: ${schedule}`);
    return;
  }

  // Schedule the task with overlap protection
  scheduledTask = cron.schedule(schedule, async () => {
    if (isGenerating) {
      console.log('📊 Digest generation already running, skipping overlapping tick');
      return;
    }
    isGenerating = true;
    console.log('📊 Running scheduled weekly digest generation...');
    try {
      await generateWeeklyDigests();
    } catch (error) {
      console.error('❌ Error in scheduled digest generation:', error);
    } finally {
      isGenerating = false;
    }
  });

  console.log(`📊 Digest scheduler started with schedule: ${schedule}`);
  console.log(`   Next run will generate digests for the previous week`);
}

/**
 * Stop the digest scheduler
 */
export function stopDigestScheduler(): void {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
    console.log('📊 Digest scheduler stopped');
  }
}

/**
 * Manually trigger digest generation (useful for testing)
 */
export async function triggerDigestGeneration(): Promise<void> {
  console.log('📊 Manually triggering digest generation...');
  await generateWeeklyDigests();
}
