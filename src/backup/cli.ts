/**
 * Backup and restore from a terminal, against DATABASE_URL.
 *
 *   npm run db:backup -- backup.json.gz      write a backup file
 *   npm run db:restore -- backup.json.gz     load it into an EMPTY, fully migrated database
 *
 * To restore a daily backup: download it from S3 (aws s3 cp), create a fresh database
 * (e.g. a new Neon branch), run `npx prisma migrate deploy` on it, then db:restore with
 * DATABASE_URL pointing at it. The restore refuses a non-empty database.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { prisma } from '../database/prisma.client';
import { createBackup, decodeBackup, encodeBackup, restoreBackup } from './backup';

async function main() {
  const [command, file] = process.argv.slice(2);
  if (!file || (command !== 'backup' && command !== 'restore')) {
    throw new Error('Usage: cli.ts backup|restore <file.json.gz>');
  }
  if (command === 'backup') {
    const backup = await createBackup(prisma);
    writeFileSync(file, encodeBackup(backup));
    console.log(`Wrote ${file}:`, Object.fromEntries(Object.entries(backup.tables).map(([t, rows]) => [t, rows.length])));
  } else {
    const counts = await restoreBackup(prisma, decodeBackup(readFileSync(file)));
    console.log(`Restored ${file}:`, counts);
  }
}

main()
  .catch(error => { console.error(error.message ?? error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
