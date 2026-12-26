/**
 * Daily backup Lambda, triggered by an EventBridge schedule. Writes a gzipped JSON backup
 * (see backup.ts) to s3://$BACKUP_BUCKET/daily/YYYY-MM-DD/... An S3 lifecycle rule should
 * expire old objects. Handler: dist/src/backup/lambda.handler
 */
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { prisma } from '../database/prisma.client';
import { createBackup, encodeBackup } from './backup';

const s3 = new S3Client({});

export const backupKey = (createdAt: string) =>
  `daily/${createdAt.slice(0, 10)}/scheduler-${createdAt.replace(/[:.]/g, '-')}.json.gz`;

export async function handler(): Promise<{ bucket: string; key: string; bytes: number; rows: number }> {
  const bucket = process.env.BACKUP_BUCKET;
  if (!bucket) throw new Error('BACKUP_BUCKET is not set.');
  const backup = await createBackup(prisma);
  const body = encodeBackup(backup);
  const key = backupKey(backup.createdAt);
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'application/gzip' }));
  const rows = Object.values(backup.tables).reduce((n, t) => n + t.length, 0);
  console.log(JSON.stringify({ msg: 'Backup written', bucket, key, bytes: body.length, rows }));
  return { bucket, key, bytes: body.length, rows };
}
