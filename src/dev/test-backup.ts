/**
 * Backup round trip against real Postgres. Needs the seed:
 *   npx tsx src/dev/test-backup.ts
 *
 * Adds a far-future fixture so every table has rows (including nulls, enums, dates, times and
 * awkward text), backs up with the CLI, creates a scratch database, migrates it, restores with
 * the CLI, and checks the scratch copy is identical. Also checks that restore refuses a
 * non-empty database and a migration mismatch. Removes the fixture and the scratch database.
 */
import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DayType, PrismaClient } from '@prisma/client';
import { createPrismaClient, prisma } from '../database/prisma.client';
import { Backup, createBackup, decodeBackup, restoreBackup } from '../backup/backup';

const RUN = Date.now().toString(36);
const scratchName = `scheduler_backup_test_${RUN}`;
const scratchUrl = (() => { const u = new URL(process.env.DATABASE_URL!); u.pathname = `/${scratchName}`; return u.toString(); })();
const dir = mkdtempSync(join(tmpdir(), 'backup-test-'));
const file = join(dir, 'backup.json.gz');
const fixture: { scheduleId?: string; periodId?: string; templateId?: string; messageId?: string } = {};
let scratch: PrismaClient | undefined;
let scratchCreated = false;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const step = (label: string) => console.log(`  PASS ${label}`);
const t = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);

/** Runs the backup CLI against a database, the way an operator would. */
function cli(command: 'backup' | 'restore', databaseUrl: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: databaseUrl };
  delete env.DIRECT_DATABASE_URL;
  execFileSync(process.execPath, [join('node_modules', 'tsx', 'dist', 'cli.mjs'), join('src', 'backup', 'cli.ts'), command, file],
    { env, stdio: 'pipe' });
}

/** Tables with rows sorted, so two backups compare by content. */
const normalize = (backup: Backup) => Object.fromEntries(Object.entries(backup.tables).sort(([a], [b]) => a.localeCompare(b))
  .map(([table, rows]) => [table, rows.map(r => JSON.stringify(r)).sort()]));

async function addFixture() {
  const store = await prisma.store.findFirstOrThrow({ where: { name: 'Sample Tea Shop' } });
  const [alice, bob, david] = await Promise.all(['alice', 'bob', 'david'].map(n => prisma.user.findUniqueOrThrow({ where: { email: `${n}@example.com` } })));
  const workType = await prisma.workType.findFirstOrThrow({ where: { storeId: store.id, name: 'Teamaker' } });
  const shiftType = await prisma.shiftType.findFirstOrThrow({ where: { storeId: store.id, name: 'Morning' } });
  const storeId = store.id;

  const template = await prisma.weeklyTemplate.create({ data: { storeId, name: `Backup ${RUN}`,
    requirements: { create: { storeId, dayOfWeek: DayType.MONDAY, shiftTypeId: shiftType.id, workTypeId: workType.id, requiredCount: 2 } } } });
  fixture.templateId = template.id;

  const monday = new Date(Date.UTC(2091, 0, 1 + ((8 - new Date(Date.UTC(2091, 0, 1)).getUTCDay()) % 7)));
  const schedule = await prisma.schedule.create({ data: { storeId, status: 'PUBLISHED', createdBy: alice.id, publishedBy: alice.id, publishedAt: new Date(),
    weeks: { create: { storeId, weekStartDate: monday, weeklyTemplateId: template.id,
      days: { create: { storeId, date: monday, dayOfWeek: DayType.MONDAY,
        adminNotes: `O'Brien — "quoted" ünïcödé 🍵\nsecond line \\ backslash`, employeeNotes: null } } } } },
    include: { weeks: { include: { days: true } } } });
  fixture.scheduleId = schedule.id;
  const dayId = schedule.weeks[0].days[0].id;
  const mine = await prisma.shiftAssignment.create({ data: { storeId, scheduleDayId: dayId, userId: bob.id, workTypeId: workType.id,
    shiftTypeId: shiftType.id, startTime: t('10:00'), endTime: t('14:00'), assignedBy: alice.id } });
  const theirs = await prisma.shiftAssignment.create({ data: { storeId, scheduleDayId: dayId, userId: david.id, workTypeId: workType.id,
    shiftTypeId: null, startTime: t('15:30'), endTime: t('23:59'), assignedBy: null } });
  const request = await prisma.coverRequest.create({ data: { storeId, shiftAssignmentId: mine.id, swapAssignmentId: theirs.id,
    requestType: 'SWAP', requestingUserId: bob.id, coveringUserId: david.id, status: 'PENDING_USER' } });
  await prisma.coverRequestEvent.create({ data: { storeId, coverRequestId: request.id, actorUserId: bob.id, eventType: 'CREATED' } });
  await prisma.scheduleRevision.create({ data: { storeId, scheduleId: schedule.id, number: 1, note: 'First — "quoted" 🍵', publishedBy: alice.id,
    snapshot: { weeks: [{ days: [{ adminNotes: "O'Brien", assignments: [] }] }] } } });
  const message = await prisma.message.create({ data: { storeId, senderUserId: alice.id, subject: 'Backup fixture', body: 'Line one\nline two', audience: 'USERS' } });
  fixture.messageId = message.id;
  await prisma.notification.create({ data: { storeId, recipientUserId: bob.id, type: 'MESSAGE', title: 'Backup fixture', body: 'Line one',
    data: { messageId: message.id }, messageId: message.id, state: 'READ', emailStatus: 'QUEUED', readAt: new Date() } });

  const period = await prisma.availabilityPeriod.create({ data: { storeId, startDate: monday, endDate: new Date(monday.getTime() + 6 * 864e5), entryMode: 'TIME' } });
  fixture.periodId = period.id;
  const submission = await prisma.userAvailability.create({ data: { storeId, availabilityPeriodId: period.id, userId: bob.id, preferredMinShifts: 2, preferredMaxShifts: 3 } });
  await prisma.dayAvailability.create({ data: { storeId, userAvailabilityId: submission.id, date: monday, startTime: t('08:00'), endTime: t('17:45') } });
  await prisma.availabilityShiftPreference.create({ data: { storeId, userAvailabilityId: submission.id, dayOfWeek: DayType.MONDAY, shiftTypeId: shiftType.id } });
}

async function main() {
  await addFixture();
  step('fixture covers every table');

  cli('backup', process.env.DATABASE_URL!);
  const original = decodeBackup(readFileSync(file));
  const empty = Object.entries(original.tables).filter(([, rows]) => rows.length === 0).map(([table]) => table);
  assert(empty.length === 0, `Every table should have rows in the backup; empty: ${empty.join(', ')}`);
  assert(original.migrations.length >= 4, 'Backup should record the applied migrations.');
  step(`CLI backup: ${Object.keys(original.tables).length} tables, ${original.migrations.length} migrations`);

  await prisma.$executeRawUnsafe(`CREATE DATABASE "${scratchName}"`);
  scratchCreated = true;
  execFileSync(process.execPath, [join('node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'],
    { env: { ...process.env, DATABASE_URL: scratchUrl, DIRECT_DATABASE_URL: '' }, stdio: 'pipe' });
  step('scratch database created and migrated');

  cli('restore', scratchUrl);
  scratch = createPrismaClient(scratchUrl, 2);
  const restored = await createBackup(scratch);
  assert(JSON.stringify(restored.migrations) === JSON.stringify(original.migrations), 'Migrations should match.');
  const [a, b] = [normalize(original), normalize(restored)];
  for (const table of Object.keys(a)) {
    assert(JSON.stringify(a[table]) === JSON.stringify(b[table]), `Table ${table} differs after restore.`);
  }
  assert(JSON.stringify(Object.keys(a)) === JSON.stringify(Object.keys(b)), 'Table lists should match.');
  step('CLI restore: every row of every table is identical');

  const notes = await scratch.scheduleDay.findFirstOrThrow({ where: { scheduleWeek: { scheduleId: fixture.scheduleId } } });
  assert(notes.adminNotes?.includes('🍵') && notes.adminNotes.includes('\n'), 'Awkward text should survive.');
  const shift = await scratch.shiftAssignment.findFirstOrThrow({ where: { scheduleDayId: notes.id, shiftTypeId: null } });
  assert(shift.endTime.toISOString() === '1970-01-01T23:59:00.000Z' && shift.assignedBy === null, 'Times and nulls should survive.');
  step('the restored data reads back correctly through Prisma');

  await restoreBackup(scratch, original).then(() => { throw new Error('Restore into a non-empty database should fail.'); },
    (error: Error) => assert(error.message.includes('not empty'), `Unexpected error: ${error.message}`));
  step('restore refuses a non-empty database');
  await restoreBackup(scratch, { ...original, migrations: original.migrations.slice(0, -1) }).then(
    () => { throw new Error('A migration mismatch should fail.'); },
    (error: Error) => assert(error.message.includes('Migration mismatch'), `Unexpected error: ${error.message}`));
  step('restore refuses a migration mismatch');

  console.log('\nBackup round trip OK.');
}

async function cleanup() {
  await scratch?.$disconnect();
  if (scratchCreated) await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${scratchName}" WITH (FORCE)`);
  if (fixture.messageId) {
    await prisma.notification.deleteMany({ where: { messageId: fixture.messageId } });
    await prisma.message.delete({ where: { id: fixture.messageId } });
  }
  if (fixture.scheduleId) {
    await prisma.scheduleRevision.deleteMany({ where: { scheduleId: fixture.scheduleId } });
    const days = await prisma.scheduleDay.findMany({ where: { scheduleWeek: { scheduleId: fixture.scheduleId } }, select: { id: true } });
    const dayIds = days.map(d => d.id);
    const requests = await prisma.coverRequest.findMany({ where: { assignment: { scheduleDayId: { in: dayIds } } }, select: { id: true } });
    await prisma.coverRequestEvent.deleteMany({ where: { coverRequestId: { in: requests.map(r => r.id) } } });
    await prisma.coverRequest.deleteMany({ where: { id: { in: requests.map(r => r.id) } } });
    await prisma.shiftAssignment.deleteMany({ where: { scheduleDayId: { in: dayIds } } });
    await prisma.scheduleDay.deleteMany({ where: { id: { in: dayIds } } });
    await prisma.scheduleWeek.deleteMany({ where: { scheduleId: fixture.scheduleId } });
    await prisma.schedule.delete({ where: { id: fixture.scheduleId } });
  }
  if (fixture.periodId) {
    const subs = (await prisma.userAvailability.findMany({ where: { availabilityPeriodId: fixture.periodId }, select: { id: true } })).map(s => s.id);
    await prisma.dayAvailability.deleteMany({ where: { userAvailabilityId: { in: subs } } });
    await prisma.availabilityShiftPreference.deleteMany({ where: { userAvailabilityId: { in: subs } } });
    await prisma.userAvailability.deleteMany({ where: { id: { in: subs } } });
    await prisma.availabilityPeriod.delete({ where: { id: fixture.periodId } });
  }
  if (fixture.templateId) {
    await prisma.weekShiftRequirement.deleteMany({ where: { weeklyTemplateId: fixture.templateId } });
    await prisma.weeklyTemplate.delete({ where: { id: fixture.templateId } });
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('Cleaned up the fixture and the scratch database.');
}

main()
  .catch(error => { console.error('\nFAIL:', error.stderr?.toString() || error.message || error); process.exitCode = 1; })
  .finally(async () => {
    try { await cleanup(); } catch (error) { console.error('Cleanup failed:', error); process.exitCode = 1; }
    await prisma.$disconnect();
  });
