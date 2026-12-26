import { NotificationType, Prisma, UserType } from '@prisma/client';
import { DatabaseExecutor } from '../database/database-client.type';
import { Schedule } from '../domain/schedule.model';

/**
 * The creator side of alerts. Every alert is a notification row, written in the same
 * transaction as the change it reports, so a rolled-back change never notifies anyone.
 * Each new row starts with email_status PENDING; outbox.ts later hands it to the email queue.
 */
export interface NewNotification {
  storeId: string;
  type: NotificationType;
  recipientUserIds: Array<string | null | undefined>;
  title: string;
  body: string;
  data?: Prisma.InputJsonValue;
  messageId?: string;
  /** Usually the person who caused the alert: they don't need to be told. */
  exceptUserId?: string;
}

/** Creates one notification per distinct active member among the recipients. Returns who got one. */
export async function notify(db: DatabaseExecutor, n: NewNotification): Promise<string[]> {
  const ids = [...new Set(n.recipientUserIds.filter((id): id is string => Boolean(id) && id !== n.exceptUserId))];
  if (!ids.length) return [];
  const active = (await db.storeUser.findMany({
    where: { storeId: n.storeId, userId: { in: ids }, archivedAt: null }, select: { userId: true },
  })).map((m) => m.userId);
  if (!active.length) return [];
  await db.notification.createMany({ data: active.map((recipientUserId) => ({
    storeId: n.storeId, recipientUserId, type: n.type, title: n.title, body: n.body,
    data: n.data, messageId: n.messageId,
  })) });
  return active;
}

/** Active members of a store, optionally only one kind. */
export async function memberIds(db: DatabaseExecutor, storeId: string, userType?: UserType): Promise<string[]> {
  return (await db.storeUser.findMany({
    where: { storeId, archivedAt: null, ...(userType ? { userType } : {}) }, select: { userId: true },
  })).map((m) => m.userId);
}

export const adminIds = (db: DatabaseExecutor, storeId: string) => memberIds(db, storeId, UserType.ADMIN);

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Monday 1 Dec" from YYYY-MM-DD. */
export function dayLabel(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}`;
}

/** "11:00 AM" from HH:mm. */
export function clock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Monday 1 Dec, 11:00 AM to 3:00 PM (Staff)". */
export function shiftLabel(s: { date: string; startTime: string; endTime: string; workTypeName: string }): string {
  return `${dayLabel(s.date)}, ${clock(s.startTime)} to ${clock(s.endTime)} (${s.workTypeName})`;
}

/**
 * The schedule as text, the same layout as the builder's Review tab:
 * a line per day, then per shift, then one line per person.
 */
export function scheduleText(schedule: Pick<Schedule, 'weeks'>, names: Map<string, string>): string {
  const lines: string[] = [];
  for (const day of schedule.weeks.flatMap((w) => w.days)) {
    if (!day.assignments.length) continue;
    lines.push(`${dayLabel(day.date)}:`);
    const groups = new Map<string, typeof day.assignments>();
    for (const a of day.assignments) {
      const key = a.shiftType?.name ?? 'Other shifts';
      groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    for (const [group, assignments] of groups) {
      lines.push(`\t${group}:`);
      for (const a of assignments) {
        const who = a.userId ? names.get(a.userId) ?? 'Former member' : 'Unfilled';
        lines.push(`\t\t${who} - ${clock(a.startTime)} to ${clock(a.endTime)} (${a.workType.name})`);
      }
    }
  }
  return lines.length ? lines.join('\n') : 'No shifts.';
}

/** One person's shifts in a schedule, one line each. */
export function personalShiftText(schedule: Pick<Schedule, 'weeks'>, userId: string): string {
  const lines = schedule.weeks.flatMap((w) => w.days).flatMap((day) => day.assignments
    .filter((a) => a.userId === userId)
    .map((a) => shiftLabel({ date: day.date, startTime: a.startTime, endTime: a.endTime, workTypeName: a.workType.name })));
  return lines.length ? lines.join('\n') : 'You have no shifts in this schedule.';
}
