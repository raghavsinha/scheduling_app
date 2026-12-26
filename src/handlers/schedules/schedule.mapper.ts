import { Prisma, ScheduleRevision } from '@prisma/client';
import { Schedule, ScheduleBody, ScheduleRevisionInfo } from '../../domain/schedule.model';
import { DayType } from '../../domain/common.types';
import { mapShiftType } from '../shift-types/shift-type.mapper';
import { localDate, localTime } from '../shared';

export const scheduleInclude = {
  weeks: {
    orderBy: { weekStartDate: 'asc' as const },
    include: {
      days: {
        orderBy: { date: 'asc' as const },
        include: {
          assignments: {
            orderBy: { startTime: 'asc' as const },
            include: {
              workType: true,
              shiftType: { include: { dayTimes: true } },
            },
          },
        },
      },
    },
  },
  revisions: { orderBy: { number: 'desc' as const }, take: 1 },
} satisfies Prisma.ScheduleInclude;

export type ScheduleRecord = Prisma.ScheduleGetPayload<{
  include: typeof scheduleInclude;
}>;

/** The working copy's content, as admins edit it. Also what a revision snapshot stores. */
export function mapScheduleBody(record: Omit<ScheduleRecord, 'revisions'>): ScheduleBody {
  return {
    id: record.id,
    storeId: record.storeId,
    status: record.status,
    createdBy: record.createdBy,
    publishedBy: record.publishedBy,
    publishedAt: record.publishedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    weeks: record.weeks.map((week) => ({
      id: week.id,
      weekStartDate: localDate(week.weekStartDate),
      weeklyTemplateId: week.weeklyTemplateId,
      days: week.days.map((day) => ({
        id: day.id,
        date: localDate(day.date),
        dayOfWeek: day.dayOfWeek as DayType,
        adminNotes: day.adminNotes,
        employeeNotes: day.employeeNotes,
        assignments: day.assignments.map((assignment) => ({
          id: assignment.id,
          userId: assignment.userId,
          workType: {
            id: assignment.workType.id,
            storeId: assignment.workType.storeId,
            name: assignment.workType.name,
            description: assignment.workType.description,
            displayOrder: assignment.workType.displayOrder,
            archived: assignment.workType.archived,
          },
          shiftType: assignment.shiftType
            ? mapShiftType(assignment.shiftType)
            : null,
          startTime: localTime(assignment.startTime),
          endTime: localTime(assignment.endTime),
          assignedBy: assignment.assignedBy,
          createdAt: assignment.createdAt.toISOString(),
          updatedAt: assignment.updatedAt.toISOString(),
        })),
      })),
    })),
  };
}

export function revisionInfo(r: Pick<ScheduleRevision, 'number' | 'note' | 'publishedBy' | 'publishedAt'>): ScheduleRevisionInfo {
  return { number: r.number, note: r.note, publishedBy: r.publishedBy, publishedAt: r.publishedAt.toISOString() };
}

/** What employees would notice: days, notes, and who works when in which role. Ignores timestamps. */
export function contentKey(body: Pick<ScheduleBody, 'weeks'>): string {
  return JSON.stringify(body.weeks.map((w) => [w.weekStartDate, w.days.map((d) => [d.date, d.adminNotes, d.employeeNotes,
    d.assignments.map((a) => [a.id, a.userId, a.workType.id, a.shiftType?.id ?? null, a.startTime, a.endTime])])]));
}

/** The admin view: the working copy plus its draft note and release state. */
export function mapSchedule(record: ScheduleRecord): Schedule {
  const body = mapScheduleBody(record);
  const latest = record.revisions[0];
  return {
    ...body,
    draftNote: record.draftNote,
    revision: latest ? revisionInfo(latest) : null,
    // A schedule published before revisions existed has no snapshot yet: its working copy is the release.
    hasUnpublishedChanges: latest
      ? contentKey(body) !== contentKey(latest.snapshot as unknown as ScheduleBody)
      : record.publishedAt === null,
  };
}

/**
 * The released view, for non-admins: a revision's snapshot (the latest by default) with admin
 * notes removed. Employees keep seeing it while admins edit, until the next publish.
 */
export function releasedSchedule(record: Omit<ScheduleRecord, 'revisions'>, revision: ScheduleRevision | undefined): Schedule {
  const body = revision ? revision.snapshot as unknown as ScheduleBody : mapScheduleBody(record);
  return {
    ...body,
    status: record.status,
    publishedBy: revision?.publishedBy ?? record.publishedBy,
    publishedAt: revision?.publishedAt.toISOString() ?? record.publishedAt?.toISOString() ?? null,
    weeks: body.weeks.map((w) => ({ ...w, days: w.days.map((d) => ({ ...d, adminNotes: null })) })),
    draftNote: null,
    revision: revision ? revisionInfo(revision) : null,
    hasUnpublishedChanges: false,
  };
}
