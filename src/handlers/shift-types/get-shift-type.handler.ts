import { DatabaseClient } from '../../database/database-client.type';
import { ShiftTypeDetail } from '../../domain/shift-type.model';
import { NotFoundError } from '../../common/errors/not-found.error';
import { mapShiftTypeDetail, shiftTypeDetailInclude } from './shift-type.mapper';
export interface GetShiftTypeInput { storeId: string; shiftTypeId: string; }
export async function getShiftType(db: DatabaseClient, input: GetShiftTypeInput): Promise<ShiftTypeDetail> {
  const row = await db.shiftType.findFirst({
    where: { id: input.shiftTypeId, storeId: input.storeId }, include: shiftTypeDetailInclude,
  });
  if (!row) throw new NotFoundError('Shift type not found.');
  return mapShiftTypeDetail(row);
}
