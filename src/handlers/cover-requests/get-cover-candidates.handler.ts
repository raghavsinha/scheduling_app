import { ScheduleStatus } from '@prisma/client';
import { DatabaseExecutor } from '../../database/database-client.type';
import { availabilitySignals, isoDay, loadAvailability } from '../schedule-builder/schedule-builder.utils';
import { assertRequesterOwnsAssignment, getPublishedAssignment, validateActiveStoreUser } from './cover-request.utils';

export interface CoverCandidate { userId: string; name: string; suggested: boolean }

/**
 * Who can take the requester's shift outright (a one-way cover), judged from that week only; the shift's owner asks.
 * Of the other active members qualified for the shift's role, it leaves out anyone who: works another published shift that day;
 * said they can't work then (a day off, no time covering the shift, or, when answering by shifts, didn't pick that weekday's
 * shift); or already has the most shifts they asked for that week. Those people are never sent, not even as "can't".
 * Suggested: 2+ shifts short of what they asked for that week (at least N, or at most N if that's all they gave).
 * Sorted: suggested first, then by how far short they are, then by name.
 */
export async function getCoverCandidates(db: DatabaseExecutor, input: { storeId: string; shiftAssignmentId: string; requestingUserId: string }): Promise<CoverCandidate[]> {
  const source = await getPublishedAssignment(db, input.storeId, input.shiftAssignmentId);
  assertRequesterOwnsAssignment(source.userId, input.requestingUserId);
  await validateActiveStoreUser(db, input.storeId, input.requestingUserId);
  const day = source.scheduleDay;
  const monday = day.scheduleWeek.weekStartDate;
  const sunday = new Date(monday); sunday.setUTCDate(sunday.getUTCDate() + 6);
  const [qualified, weekShifts] = await Promise.all([
    db.storeUserWorkType.findMany({ where: { storeId: input.storeId, workTypeId: source.workTypeId, userId: { not: input.requestingUserId },
      membership: { archivedAt: null } }, include: { user: true } }),
    db.shiftAssignment.findMany({ where: { storeId: input.storeId, userId: { not: null },
      scheduleDay: { date: { gte: monday, lte: sunday }, scheduleWeek: { schedule: { status: ScheduleStatus.PUBLISHED } } } },
    select: { userId: true, scheduleDay: { select: { date: true } } } }),
  ]);
  const rows = await Promise.all(qualified.map(async ({ userId, user }) => {
    const mine = weekShifts.filter((a) => a.userId === userId);
    const submission = await loadAvailability(db, input.storeId, userId, day.date);
    const { available } = availabilitySignals(submission, day.date, source.startTime, source.endTime, day.dayOfWeek, source.shiftTypeId);
    // Answering by shifts, an unpicked weekday (or that day's shift left unpicked) means they'd rather not; no picks at all is no answer.
    const picks = submission?.availabilityPeriod.entryMode === 'SHIFT' ? submission.shiftPreferences : [];
    const picked = !picks.length || picks.some((p) => p.dayOfWeek === day.dayOfWeek && (!source.shiftTypeId || p.shiftTypeId === source.shiftTypeId));
    const wants = submission?.preferredMinShifts ?? submission?.preferredMaxShifts ?? null;
    const max = submission?.preferredMaxShifts ?? null;
    const worksThatDay = mine.some((a) => isoDay(a.scheduleDay.date) === isoDay(day.date));
    const canTake = !worksThatDay && available && picked && (max === null || mine.length < max);
    const short = wants === null ? 0 : wants - mine.length;
    return { userId, name: user.name, canTake, suggested: short >= 2, short };
  }));
  return rows.filter((c) => c.canTake)
    .sort((a, b) => Number(b.suggested) - Number(a.suggested) || b.short - a.short || a.name.localeCompare(b.name))
    .map(({ userId, name, suggested }) => ({ userId, name, suggested }));
}
