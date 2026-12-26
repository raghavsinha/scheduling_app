import { gunzipSync, gzipSync } from 'node:zlib';
import { Prisma } from '@prisma/client';
import { DatabaseClient, DatabaseExecutor } from '../database/database-client.type';

/**
 * Logical backup of every table's rows as JSON, taken in one consistent snapshot.
 *
 * The schema is not in the backup: it comes from prisma/migrations. A backup records which
 * migrations its database had, and restoring requires a target with exactly those applied.
 * Used instead of pg_dump because the Lambda Node runtime has no pg_dump binary.
 *
 * shortcut: the whole database is held in memory, which suits this app's few-MB database;
 * switch to a pg_dump container image if it ever grows past ~100 MB.
 */
export interface Backup {
  format: 'scheduling-app-backup';
  version: 1;
  createdAt: string;
  /** Applied migration names, in order. */
  migrations: string[];
  /** Table name → its rows, as Postgres's own JSON for each row. */
  tables: Record<string, unknown[]>;
}

const MIGRATIONS_TABLE = '_prisma_migrations';
const quote = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

async function listTables(db: DatabaseExecutor): Promise<string[]> {
  const rows = await db.$queryRaw<Array<{ name: string }>>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> ${MIGRATIONS_TABLE}
    ORDER BY table_name`;
  return rows.map(r => r.name);
}

async function appliedMigrations(db: DatabaseExecutor): Promise<string[]> {
  const rows = await db.$queryRaw<Array<{ name: string }>>`
    SELECT migration_name AS name FROM _prisma_migrations
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`;
  return rows.map(r => r.name);
}

async function foreignKeys(db: DatabaseExecutor): Promise<Array<{ child: string; parent: string }>> {
  return db.$queryRaw<Array<{ child: string; parent: string }>>`
    SELECT child.relname AS child, parent.relname AS parent
    FROM pg_constraint c
    JOIN pg_class child ON child.oid = c.conrelid
    JOIN pg_class parent ON parent.oid = c.confrelid
    JOIN pg_namespace n ON n.oid = child.relnamespace
    WHERE c.contype = 'f' AND n.nspname = 'public'`;
}

/** Orders tables so every table comes after the tables its foreign keys point at. */
export function insertionOrder(tables: string[], edges: Array<{ child: string; parent: string }>): string[] {
  const parents = new Map(tables.map(t => [t, new Set<string>()]));
  for (const { child, parent } of edges) parents.get(child)?.add(parent);
  const ordered: string[] = [];
  const remaining = new Set(tables);
  while (remaining.size) {
    const ready = [...remaining].filter(t => [...parents.get(t)!].every(p => !remaining.has(p))).sort();
    // A self-reference or cycle would need row-level ordering, which this schema never needs.
    if (!ready.length) throw new Error(`Foreign keys form a cycle among: ${[...remaining].join(', ')}`);
    for (const t of ready) { ordered.push(t); remaining.delete(t); }
  }
  return ordered;
}

export async function createBackup(db: DatabaseClient): Promise<Backup> {
  return db.$transaction(async (tx) => {
    // Must be the transaction's first statement. Repeatable read gives every query the same snapshot.
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const tables: Record<string, unknown[]> = {};
    for (const table of await listTables(tx)) {
      const [{ rows }] = await tx.$queryRawUnsafe<Array<{ rows: string }>>(
        `SELECT coalesce(json_agg(t), '[]')::text AS rows FROM ${quote(table)} t`);
      tables[table] = JSON.parse(rows);
    }
    return { format: 'scheduling-app-backup', version: 1, createdAt: new Date().toISOString(),
      migrations: await appliedMigrations(tx), tables } satisfies Backup;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 30_000, timeout: 60_000 }); // maxWait: a sleeping Neon may need to wake
}

export const encodeBackup = (backup: Backup): Buffer => gzipSync(JSON.stringify(backup));

export function decodeBackup(data: Buffer): Backup {
  const backup = JSON.parse(gunzipSync(data).toString('utf8'));
  if (backup?.format !== 'scheduling-app-backup' || backup.version !== 1
    || !Array.isArray(backup.migrations) || typeof backup.tables !== 'object' || backup.tables === null) {
    throw new Error('Not a scheduling-app backup (version 1).');
  }
  return backup;
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Loads a backup into an empty database that has exactly the backup's migrations applied
 * (run `prisma migrate deploy` on it first). Refuses anything else, and either restores
 * everything or nothing.
 */
export async function restoreBackup(db: DatabaseClient, backup: Backup): Promise<Record<string, number>> {
  return db.$transaction(async (tx) => {
    const migrations = await appliedMigrations(tx);
    if (!sameList(migrations, backup.migrations)) {
      throw new Error(`Migration mismatch. Backup has [${backup.migrations.join(', ')}], target has [${migrations.join(', ')}].`);
    }
    const tables = await listTables(tx);
    if (!sameList(tables, Object.keys(backup.tables).sort())) {
      throw new Error(`Table mismatch. Backup has [${Object.keys(backup.tables).sort().join(', ')}], target has [${tables.join(', ')}].`);
    }
    for (const table of tables) {
      const [{ found }] = await tx.$queryRawUnsafe<Array<{ found: boolean }>>(`SELECT EXISTS (SELECT 1 FROM ${quote(table)}) AS found`);
      if (found) throw new Error(`Target database is not empty (${table} has rows). Restore only into a fresh database.`);
    }
    const counts: Record<string, number> = {};
    for (const table of insertionOrder(tables, await foreignKeys(tx))) {
      const rows = backup.tables[table];
      counts[table] = rows.length;
      if (!rows.length) continue;
      // json_populate_recordset casts each JSON field to the column's type (uuid, date, time, enum...).
      await tx.$executeRawUnsafe(
        `INSERT INTO ${quote(table)} SELECT * FROM json_populate_recordset(NULL::${quote(table)}, $1::json)`, JSON.stringify(rows));
    }
    return counts;
  }, { maxWait: 30_000, timeout: 120_000 });
}
