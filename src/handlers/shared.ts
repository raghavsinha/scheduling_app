import { DatabaseExecutor, TransactionClient } from '../database/database-client.type';
import { NotFoundError } from '../common/errors/not-found.error';
import { ValidationError } from '../common/errors/validation.error';

/** A calendar date is stored as UTC midnight, independent of machine timezone. */
export function date(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ValidationError('Date must use YYYY-MM-DD format.');
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ValidationError('Invalid calendar date.');
  }
  return parsed;
}

export function time(value: string): Date {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new ValidationError('Time must use HH:mm format.');
  }
  return new Date(`1970-01-01T${value}:00.000Z`);
}

export function localDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function localTime(value: Date): string {
  return value.toISOString().slice(11, 16);
}

/** Throws unless `zone` is an IANA time zone this runtime (and so Postgres) understands. */
export function assertTimeZone(zone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    throw new ValidationError(`Unknown time zone: ${zone}.`);
  }
  return zone;
}

/** Today's calendar date in the given zone, as UTC midnight like every stored date. */
export function todayIn(zone: string, now = new Date()): Date {
  return date(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now));
}

export async function requireStore(db: DatabaseExecutor, storeId: string) {
  const store = await db.store.findUnique({ where: { id: storeId } });
  if (!store) throw new NotFoundError('Store not found.');
  return store;
}

export async function requireMembership(db: DatabaseExecutor, storeId: string, userId: string) {
  const membership = await db.storeUser.findUnique({
    where: { storeId_userId: { storeId, userId } },
  });
  if (!membership || membership.archivedAt) {
    throw new ValidationError('Active store membership is required.');
  }
  return membership;
}

/**
 * Row locks, held until the surrounding transaction ends. Only meaningful on a
 * transaction client. Lock order everywhere: schedule, cover request, then
 * members sorted by user id, so concurrent callers cannot deadlock.
 */

/** Serializes every change to one employee's shifts in a store. */
export async function lockMembers(tx: TransactionClient, storeId: string, userIds: Array<string | null | undefined>) {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))].sort();
  if (!ids.length) return;
  await tx.$queryRaw`SELECT user_id FROM store_users
    WHERE store_id = ${storeId}::uuid AND user_id = ANY(${ids}::uuid[])
    ORDER BY user_id FOR NO KEY UPDATE`;
}

/** Blocks publishing (or other updates) of the schedule owning this day until the transaction ends. */
export async function lockScheduleOfDay(tx: TransactionClient, storeId: string, scheduleDayId: string) {
  await lockSchedulesOfDays(tx, storeId, [scheduleDayId]);
}

/** Share-locks the schedules owning these days, in id order (a swap can touch two schedules). */
export async function lockSchedulesOfDays(tx: TransactionClient, storeId: string, scheduleDayIds: string[]) {
  await tx.$queryRaw`SELECT s.id FROM schedules s
    JOIN schedule_weeks w ON w.schedule_id = s.id
    JOIN schedule_days d ON d.schedule_week_id = w.id
    WHERE d.id = ANY(${scheduleDayIds}::uuid[]) AND s.store_id = ${storeId}::uuid
    ORDER BY s.id FOR SHARE OF s`;
}

/**
 * Locks one schedule row. 'share' for edits to its content (many may run at once),
 * 'update' for publish and archive, which must see a content snapshot nobody is changing.
 */
export async function lockSchedule(tx: TransactionClient, storeId: string, scheduleId: string, mode: 'share' | 'update') {
  if (mode === 'share') await tx.$queryRaw`SELECT id FROM schedules WHERE id = ${scheduleId}::uuid AND store_id = ${storeId}::uuid FOR SHARE`;
  else await tx.$queryRaw`SELECT id FROM schedules WHERE id = ${scheduleId}::uuid AND store_id = ${storeId}::uuid FOR UPDATE`;
}

export async function lockCoverRequest(tx: TransactionClient, coverRequestId: string) {
  await tx.$queryRaw`SELECT id FROM cover_requests WHERE id = ${coverRequestId}::uuid FOR NO KEY UPDATE`;
}
