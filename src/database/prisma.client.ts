import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Connections each process may hold. Every Lambda instance has its own pool, so deployed
 * functions set DATABASE_POOL_MAX to 1-2; unset, pg's default of 10 applies (fine locally).
 */
export function poolMax(value = process.env.DATABASE_POOL_MAX): number | undefined {
  if (value === undefined || value === '') return undefined;
  const max = Number(value);
  if (!Number.isInteger(max) || max < 1) throw new Error(`DATABASE_POOL_MAX must be a positive integer, got "${value}".`);
  return max;
}

/**
 * The app always connects with DATABASE_URL. On Neon that is the pooled endpoint; migrations
 * use the direct endpoint instead (DIRECT_DATABASE_URL, read by prisma.config.ts).
 */
export function createPrismaClient(connectionString = process.env.DATABASE_URL!, max = poolMax()): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, ...(max ? { max } : {}) }),
    // Prisma waits only 2 s by default to start a transaction. Neon scales to zero, and waking it
    // plus a TLS connect can take longer, so the first transaction after a quiet spell would fail.
    transactionOptions: { maxWait: 10_000 },
  });
}

export const prisma = createPrismaClient();
