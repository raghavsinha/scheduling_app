import { DayType, Prisma } from '@prisma/client';
import { ValidationError } from '../../common/errors/validation.error';
import { DatabaseClient } from '../../database/database-client.type';

const DAYS = [
  DayType.MONDAY, DayType.TUESDAY, DayType.WEDNESDAY,
  DayType.THURSDAY, DayType.FRIDAY, DayType.SATURDAY, DayType.SUNDAY,
] as const;

export interface GenerateScheduleWeekInput {
  storeId: string;
  scheduleId: string;
  weekStartDate: Date;
  weeklyTemplateId: string | null;
  /** Copy people, hours and roles from this week instead of generating slots from a template. */
  copyFromWeekId?: string | null;
}

/** Checks a week request's source: a template or a week to copy, never both. */
export async function validateWeekSource(
  db: Prisma.TransactionClient | DatabaseClient,
  storeId: string,
  week: { weeklyTemplateId?: string | null; copyFromWeekId?: string | null },
): Promise<void> {
  if (week.weeklyTemplateId && week.copyFromWeekId) {
    throw new ValidationError('Choose a template or a week to copy, not both.');
  }
  if (week.weeklyTemplateId) {
    const template = await db.weeklyTemplate.findFirst({ where: { id: week.weeklyTemplateId, storeId, archived: false } });
    if (!template) throw new ValidationError('Invalid or archived weekly template.');
  }
  if (week.copyFromWeekId) {
    const source = await db.scheduleWeek.findFirst({ where: { id: week.copyFromWeekId, storeId } });
    if (!source) throw new ValidationError('The week to copy was not found in this store.');
  }
}

/**
 * Copies a week's shifts onto a new week, weekday by weekday. People who are no longer active or
 * qualified for the role become empty slots; shifts in archived roles are skipped, and archived
 * shift types, or ones that no longer allow the role, are dropped (the hours stay). Day notes are not copied: they belong to dates.
 */
async function copyWeekAssignments(db: Prisma.TransactionClient, input: { storeId: string; sourceWeekId: string; days: Map<DayType, string> }) {
  const source = await db.scheduleDay.findMany({
    where: { scheduleWeekId: input.sourceWeekId, storeId: input.storeId },
    include: { assignments: { include: { workType: true, shiftType: true } } },
  });
  const allowed = new Set((await db.shiftTypeWorkType.findMany({ where: { storeId: input.storeId }, select: { shiftTypeId: true, workTypeId: true } }))
    .map((a) => `${a.shiftTypeId}:${a.workTypeId}`));
  const qualified = new Set((await db.storeUserWorkType.findMany({
    where: { storeId: input.storeId, membership: { archivedAt: null } }, select: { userId: true, workTypeId: true },
  })).map((q) => `${q.userId}:${q.workTypeId}`));
  const slots: Prisma.ShiftAssignmentCreateManyInput[] = [];
  for (const day of source) {
    const target = input.days.get(day.dayOfWeek);
    if (!target) continue;
    for (const a of day.assignments) {
      if (a.workType.archived) continue;
      slots.push({
        storeId: input.storeId, scheduleDayId: target,
        userId: a.userId && qualified.has(`${a.userId}:${a.workTypeId}`) ? a.userId : null,
        workTypeId: a.workTypeId, shiftTypeId: a.shiftType && !a.shiftType.archived && allowed.has(`${a.shiftTypeId}:${a.workTypeId}`) ? a.shiftTypeId : null,
        startTime: a.startTime, endTime: a.endTime, assignedBy: null,
      });
    }
  }
  if (slots.length) await db.shiftAssignment.createMany({ data: slots });
}

export async function createScheduleWeekInternal(
  db: Prisma.TransactionClient,
  input: GenerateScheduleWeekInput,
): Promise<string> {
  const copySource = input.copyFromWeekId
    ? await db.scheduleWeek.findFirst({ where: { id: input.copyFromWeekId, storeId: input.storeId } })
    : null;
  if (input.copyFromWeekId && !copySource) throw new ValidationError('The week to copy was not found in this store.');
  const week = await db.scheduleWeek.create({
    data: {
      storeId: input.storeId,
      scheduleId: input.scheduleId,
      weekStartDate: input.weekStartDate,
      weeklyTemplateId: copySource ? copySource.weeklyTemplateId : input.weeklyTemplateId,
    },
  });
  if (copySource) {
    const days = new Map<DayType, string>();
    for (let index = 0; index < 7; index += 1) {
      const date = new Date(input.weekStartDate);
      date.setUTCDate(date.getUTCDate() + index);
      const day = await db.scheduleDay.create({ data: { storeId: input.storeId, scheduleWeekId: week.id, date, dayOfWeek: DAYS[index] } });
      days.set(DAYS[index], day.id);
    }
    await copyWeekAssignments(db, { storeId: input.storeId, sourceWeekId: copySource.id, days });
    return week.id;
  }

  const requirements = input.weeklyTemplateId
    ? await db.weekShiftRequirement.findMany({
        where: {
          weeklyTemplateId: input.weeklyTemplateId,
          storeId: input.storeId,
        },
      })
    : [];
  const shiftTypeIds = [...new Set(requirements.map((r) => r.shiftTypeId))];
  const shiftTimes = shiftTypeIds.length
    ? await db.shiftTypeDayTime.findMany({
        where: {
          storeId: input.storeId,
          shiftTypeId: { in: shiftTypeIds },
        },
      })
    : [];

  const allowed = requirements.length
    ? new Set((await db.shiftTypeWorkType.findMany({ where: { storeId: input.storeId, shiftTypeId: { in: shiftTypeIds } }, select: { shiftTypeId: true, workTypeId: true } }))
      .map((a) => `${a.shiftTypeId}:${a.workTypeId}`))
    : new Set<string>();
  // Prevalidate the template before creating concrete days or slots.
  for (const requirement of requirements) {
    if (!Number.isInteger(requirement.requiredCount) || requirement.requiredCount < 0) {
      throw new ValidationError('Invalid shift requirement count.');
    }
    if (requirement.requiredCount > 0 && !allowed.has(`${requirement.shiftTypeId}:${requirement.workTypeId}`)) {
      throw new ValidationError('The template has a slot whose work type the shift type no longer allows. Update the template first.');
    }
    if (requirement.requiredCount > 0 && !shiftTimes.some(
      (t) => t.shiftTypeId === requirement.shiftTypeId &&
             t.dayOfWeek === requirement.dayOfWeek &&
             t.startTime.getTime() < t.endTime.getTime(),
    )) {
      throw new ValidationError(
        `Shift type has no valid time for ${requirement.dayOfWeek}.`,
      );
    }
  }

  for (let index = 0; index < 7; index += 1) {
    const date = new Date(input.weekStartDate);
    date.setUTCDate(date.getUTCDate() + index);
    const dayOfWeek = DAYS[index];
    const day = await db.scheduleDay.create({
      data: {
        storeId: input.storeId,
        scheduleWeekId: week.id,
        date,
        dayOfWeek,
      },
    });

    const slots: Prisma.ShiftAssignmentCreateManyInput[] = [];
    for (const requirement of requirements.filter((r) => r.dayOfWeek === dayOfWeek)) {
      const shiftTime = shiftTimes.find(
        (t) => t.shiftTypeId === requirement.shiftTypeId &&
               t.dayOfWeek === dayOfWeek,
      );
      if (requirement.requiredCount === 0) continue;
      if (!shiftTime) throw new ValidationError('Missing shift type time.');
      for (let count = 0; count < requirement.requiredCount; count += 1) {
        slots.push({
          storeId: input.storeId,
          scheduleDayId: day.id,
          userId: null,
          workTypeId: requirement.workTypeId,
          shiftTypeId: requirement.shiftTypeId,
          startTime: shiftTime.startTime,
          endTime: shiftTime.endTime,
          assignedBy: null,
        });
      }
    }
    if (slots.length) await db.shiftAssignment.createMany({ data: slots });
  }
  return week.id;
}
