import { DayType } from '@prisma/client';
import { DatabaseExecutor } from '../../database/database-client.type';
import { ValidationError } from '../../common/errors/validation.error';

export interface ShiftTypeDayTimeInput {
  dayOfWeek: DayType;
  startTime: string;
  endTime: string;
}
const LOCAL_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export function parseTime(value: string): Date {
  if (!LOCAL_TIME.test(value)) throw new ValidationError('Time must use HH:mm format.');
  return new Date(`1970-01-01T${value}:00.000Z`);
}
export function validateDayTimes(times: ShiftTypeDayTimeInput[]): void {
  const days = new Set<DayType>();
  for (const entry of times) {
    if (!Object.values(DayType).includes(entry.dayOfWeek)) {
      throw new ValidationError('Unknown day of week.');
    }
    if (days.has(entry.dayOfWeek)) throw new ValidationError('Duplicate day of week.');
    days.add(entry.dayOfWeek);
    if (parseTime(entry.startTime) >= parseTime(entry.endTime)) {
      throw new ValidationError('Shift end time must be after start time.');
    }
  }
}

/** A shift type's allowed work types: at least one, no repeats, all this store's and not archived. */
export async function validateAllowedWorkTypes(db: DatabaseExecutor, storeId: string, workTypeIds: string[]): Promise<void> {
  if (!workTypeIds.length) throw new ValidationError('Choose at least one work type that can work this shift.');
  if (new Set(workTypeIds).size !== workTypeIds.length) throw new ValidationError('Duplicate work type.');
  const count = await db.workType.count({ where: { storeId, archived: false, id: { in: workTypeIds } } });
  if (count !== workTypeIds.length) throw new ValidationError('Work types must belong to this store and not be archived.');
}

/** Whether a work type may staff a shift type. */
export async function isAllowedOnShift(db: DatabaseExecutor, shiftTypeId: string, workTypeId: string): Promise<boolean> {
  return !!(await db.shiftTypeWorkType.findUnique({ where: { shiftTypeId_workTypeId: { shiftTypeId, workTypeId } } }));
}
