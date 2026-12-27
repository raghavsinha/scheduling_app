import { DatabaseClient } from '../../database/database-client.type';
import { ShiftTypeDetail } from '../../domain/shift-type.model';
import { mapShiftTypeDetail, shiftTypeDetailInclude } from './shift-type.mapper';
export interface ListShiftTypesInput { storeId: string; includeArchived?: boolean; }
export async function listShiftTypes(db: DatabaseClient, input: ListShiftTypesInput): Promise<ShiftTypeDetail[]> {
  const rows = await db.shiftType.findMany({
    where: { storeId: input.storeId, ...(!input.includeArchived ? { archived: false } : {}) },
    include: shiftTypeDetailInclude, orderBy: { name: 'asc' },
  });
  return rows.map(mapShiftTypeDetail);
}
