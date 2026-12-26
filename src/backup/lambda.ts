/**
 * Daily backup Lambda, triggered by an EventBridge schedule. Writes a gzipped JSON backup
 * (see backup.ts) to s3://$BACKUP_BUCKET/daily/YYYY-MM-DD/... An S3 lifecycle rule should
 * expire old objects. Handler: dist/src/backup/lambda.handler
 *
 * Logs one JSON line per step (read, verify, upload, done), and on failure the step that failed.
 */
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPrismaClient } from '../database/prisma.client';
import { once, resolveDatabaseUrl } from '../database/database-url';
import { createLog, errorFields } from '../common/log';
import { Backup, createBackup, decodeBackup, encodeBackup } from './backup';

const s3 = new S3Client({});
const database = once(async () => createPrismaClient(await resolveDatabaseUrl()));

export const backupKey = (createdAt: string) =>
  `daily/${createdAt.slice(0, 10)}/scheduler-${createdAt.replace(/[:.]/g, '-')}.json.gz`;

const rowCounts = (backup: Backup) => Object.fromEntries(Object.entries(backup.tables).map(([t, rows]) => [t, rows.length]));

/** Decodes the encoded bytes and checks they hold exactly what was read. Throws on any mismatch. */
export function verifyBackup(backup: Backup, body: Buffer): void {
  const decoded = decodeBackup(body); // also checks the format version and shape
  const expected = JSON.stringify([backup.createdAt, backup.migrations, rowCounts(backup)]);
  const actual = JSON.stringify([decoded.createdAt, decoded.migrations, rowCounts(decoded)]);
  if (actual !== expected) throw new Error(`Encoded backup does not match what was read: expected ${expected}, got ${actual}.`);
}

export async function handler(_event?: unknown, context?: { awsRequestId?: string }) {
  const log = createLog({ awsRequestId: context?.awsRequestId });
  const started = Date.now();
  let step = 'start';
  try {
    const bucket = process.env.BACKUP_BUCKET;
    if (!bucket) throw new Error('BACKUP_BUCKET is not set.');
    log('info', 'Backup started', { bucket });

    step = 'read';
    const backup = await createBackup(await database());
    const rows = Object.values(backup.tables).reduce((n, t) => n + t.length, 0);
    log('info', 'Database read', { backupCreatedAt: backup.createdAt, tables: Object.keys(backup.tables).length,
      migrations: backup.migrations.length, latestMigration: backup.migrations.at(-1), rows, rowsPerTable: rowCounts(backup), ms: Date.now() - started });

    step = 'verify';
    const body = encodeBackup(backup);
    verifyBackup(backup, body);
    log('info', 'Backup verified', { bytes: body.length, rows });

    step = 'upload';
    const key = backupKey(backup.createdAt);
    log('info', 'Uploading to S3', { bucket, key, bytes: body.length });
    const put = await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'application/gzip' }));
    const uploadedAt = new Date().toISOString();

    log('info', 'Backup uploaded', { bucket, key, backupCreatedAt: backup.createdAt, uploadedAt,
      bytes: body.length, rows, etag: put.ETag, ms: Date.now() - started });
    return { bucket, key, bytes: body.length, rows, backupCreatedAt: backup.createdAt, uploadedAt };
  } catch (error) {
    log('error', 'Backup failed', { step, ...errorFields(error), ms: Date.now() - started });
    throw error;
  }
}
