import { CoverRequestStatus, ScheduleStatus } from '@prisma/client';
import { DayType } from '../../domain/common.types';
import { DatabaseClient } from '../../database/database-client.type';
import { date, localDate, todayIn } from '../shared';
import { ACTIVE_REQUEST_STATUSES, expireCoverRequests } from '../cover-requests/cover-request.utils';
import { releasedSchedule } from './schedule.mapper';

export interface MyShift {
  assignmentId: string; scheduleId: string; revision: number | null; date: string; dayOfWeek: DayType;
  startTime: string; endTime: string; workType: { id: string; name: string }; shiftType: { id: string; name: string } | null;
  employeeNotes: string | null; coverRequest: { id: string; status: CoverRequestStatus } | null;
}

/**
 * The phone's home screen: the caller's released shifts from `from` (default: today in the store's
 * time zone) onwards, across published schedules, with any unresolved cover request on each.
 */
export async function listMyShifts(db: DatabaseClient, input: { storeId: string; userId: string; from?: string }): Promise<MyShift[]> {
  const store = await db.store.findUniqueOrThrow({ where: { id: input.storeId } });
  const from = input.from ? date(input.from) : todayIn(store.timeZone);
  const weekBefore = new Date(from);
  weekBefore.setUTCDate(weekBefore.getUTCDate() - 6);
  const schedules = await db.schedule.findMany({
    where: { storeId: input.storeId, status: ScheduleStatus.PUBLISHED, weeks: { some: { weekStartDate: { gte: weekBefore } } } },
    include: { weeks: { include: { days: { include: { assignments: { include: { workType: true, shiftType: { include: { dayTimes: true } } } } } } } }, revisions: { orderBy: { number: 'desc' }, take: 1 } },
  });
  const fromIso = localDate(from);
  const shifts: MyShift[] = schedules.flatMap((record) => {
    const released = releasedSchedule(record, record.revisions[0]);
    return released.weeks.flatMap((w) => w.days).filter((d) => d.date >= fromIso).flatMap((d) => d.assignments
      .filter((a) => a.userId === input.userId)
      .map((a) => ({
        assignmentId: a.id, scheduleId: record.id, revision: released.revision?.number ?? null, date: d.date, dayOfWeek: d.dayOfWeek,
        startTime: a.startTime, endTime: a.endTime, workType: { id: a.workType.id, name: a.workType.name },
        shiftType: a.shiftType ? { id: a.shiftType.id, name: a.shiftType.name } : null, employeeNotes: d.employeeNotes, coverRequest: null,
      })));
  });
  await expireCoverRequests(db, input.storeId);
  const requests = await db.coverRequest.findMany({ where: { storeId: input.storeId, requestingUserId: input.userId, status: { in: ACTIVE_REQUEST_STATUSES }, shiftAssignmentId: { in: shifts.map((s) => s.assignmentId) } } });
  for (const s of shifts) {
    const r = requests.find((x) => x.shiftAssignmentId === s.assignmentId);
    if (r) s.coverRequest = { id: r.id, status: r.status };
  }
  return shifts.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
}
