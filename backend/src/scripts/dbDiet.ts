/**
 * DB diet: blank out the HTML `content` of old archived articles nobody
 * liked, shared, or commented on, then VACUUM.
 *
 * Title, excerpt, and url are kept, so the article still opens with the
 * excerpt and a link to the source.
 *
 * Usage (from backend/):
 *   npm run db:diet -- --dry-run      # counts only, no writes
 *   npm run db:diet -- --days 120     # older than 120 days (default 90)
 *   npm run db:diet
 */
import { prisma, connectDatabase } from '../config/database';

const BATCH_SIZE = 2000;

function parseArgs(argv: string[]): { dryRun: boolean; days: number } {
  let dryRun = false;
  let days = 90;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--days') {
      const value = parseInt(argv[i + 1], 10);
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`--days needs a non-negative integer, got "${argv[i + 1]}"`);
      }
      days = value;
      i++;
    } else if (arg.startsWith('--days=')) {
      const value = parseInt(arg.slice('--days='.length), 10);
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`--days needs a non-negative integer, got "${arg}"`);
      }
      days = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { dryRun, days };
}

async function dbSizeMb(): Promise<number> {
  const [pc] = await prisma.$queryRawUnsafe<Array<{ page_count: number | bigint }>>('PRAGMA page_count');
  const [ps] = await prisma.$queryRawUnsafe<Array<{ page_size: number | bigint }>>('PRAGMA page_size');
  const bytes = Number(pc.page_count) * Number(ps.page_size);
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

async function main(): Promise<void> {
  const { dryRun, days } = parseArgs(process.argv.slice(2));
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  await connectDatabase();

  const where = {
    archivedAt: { not: null, lt: cutoff },
    content: { not: '' },
    likes: { none: {} },
    shares: { none: {} },
    comments: { none: {} },
  };

  const before = await dbSizeMb();
  const candidates = await prisma.article.count({ where });
  console.log(`DB size before: ${before} MB`);
  console.log(`Articles archived before ${cutoff.toISOString()} (${days}d) with content and no likes/shares/comments: ${candidates}`);

  if (dryRun) {
    console.log('Dry run — nothing written.');
    return;
  }

  let done = 0;
  while (true) {
    const batch = await prisma.article.findMany({
      where,
      select: { id: true },
      take: BATCH_SIZE,
    });
    if (batch.length === 0) break;

    const result = await prisma.article.updateMany({
      where: { id: { in: batch.map(a => a.id) } },
      data: { content: '' },
    });
    done += result.count;
    console.log(`Blanked ${done}/${candidates}`);

    if (result.count === 0) {
      // Shouldn't happen (the where excludes already-blank rows), but never spin forever.
      console.error('updateMany changed no rows; stopping to avoid an infinite loop');
      break;
    }
  }

  console.log('Running VACUUM (this can take a few minutes on a large file)...');
  await prisma.$executeRawUnsafe('VACUUM');

  const after = await dbSizeMb();
  console.log(`DB size after: ${after} MB (was ${before} MB, saved ${Math.round((before - after) * 10) / 10} MB)`);
}

main()
  .catch((error) => {
    console.error('db:diet failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
