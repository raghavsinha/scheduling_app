import { DatabaseClient } from '../../database/database-client.type';
import { ShiftTypeDetail } from '../../domain/shift-type.model';
import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { mapShiftTypeDetail, shiftTypeDetailInclude } from './shift-type.mapper';
import { ShiftTypeDayTimeInput, parseTime, validateAllowedWorkTypes, validateDayTimes } from './shift-type-validation.utils';

export interface CreateShiftTypeInput {
  storeId: string;
  name: string;
  description?: string | null;
  dayTimes?: ShiftTypeDayTimeInput[];
  /** Work types allowed to staff this shift; at least one. */
  workTypeIds: string[];
}
export async function createShiftType(db: DatabaseClient, input: CreateShiftTypeInput): Promise<ShiftTypeDetail> {
  const name = input.name.trim();
  if (!name) throw new ValidationError('Shift type name is required.');
  validateDayTimes(input.dayTimes ?? []);
  const store = await db.store.findUnique({ where: { id: input.storeId } });
  if (!store) throw new NotFoundError('Store not found.');
  const duplicate = await db.shiftType.findUnique({
    where: { storeId_name: { storeId: input.storeId, name } },
  });
  if (duplicate) throw new ConflictError('Shift type name is already used by this store.');
  await validateAllowedWorkTypes(db, input.storeId, input.workTypeIds);
  const created = await db.shiftType.create({
    data: {
      storeId: input.storeId, name, description: input.description?.trim() || null,
      dayTimes: {
        create: (input.dayTimes ?? []).map(t => ({
          storeId: input.storeId, dayOfWeek: t.dayOfWeek,
          startTime: parseTime(t.startTime), endTime: parseTime(t.endTime),
        })),
      },
      workTypes: { create: input.workTypeIds.map(workTypeId => ({ storeId: input.storeId, workTypeId })) },
    },
    include: shiftTypeDetailInclude,
  });
  return mapShiftTypeDetail(created);
}
