import { PrismaClient } from '@prisma/client';

// Initialize Prisma Client
export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
});

/**
 * Connect and set SQLite pragmas. WAL lets readers and the poller overlap;
 * busy_timeout waits instead of throwing SQLITE_BUSY under contention.
 */
export async function connectDatabase(): Promise<void> {
  await prisma.$connect();
  if ((process.env.DATABASE_URL || '').startsWith('file:')) {
    await prisma.$queryRawUnsafe('PRAGMA journal_mode=WAL');
    await prisma.$queryRawUnsafe('PRAGMA busy_timeout=5000');
  }
}

// Graceful shutdown
process.on('beforeExit', async () => {
  await prisma.$disconnect();
});
