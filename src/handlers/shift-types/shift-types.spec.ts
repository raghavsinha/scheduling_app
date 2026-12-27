import { DayType } from '@prisma/client';
import { createMockDatabase, MockDatabaseClient } from '../../test/database.mock';
import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { createShiftType } from './create-shift-type.handler';
import { getShiftType } from './get-shift-type.handler';
import { listShiftTypes } from './list-shift-types.handler';
import { updateShiftType } from './update-shift-type.handler';
import { deleteShiftType } from './delete-shift-type.handler';
import { validateDayTimes } from './shift-type-validation.utils';

describe('Shift Type handlers', () => {
  let db: MockDatabaseClient;
  const now = new Date('2026-09-07T00:00:00.000Z');
  const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);
  const store = { id:'store-1', name:'Sample Tea Shop', ownerUserId:'owner-1', createdAt:now, timeZone:'UTC', coverApprovalRequired:false };
  const row = {
    id: 'shift-1', storeId:'store-1', name:'Morning', description:null, archived:false,
    dayTimes: [{
      id:'daytime-1', storeId:'store-1', shiftTypeId:'shift-1', dayOfWeek:DayType.MONDAY,
      startTime:time('10:00'), endTime:time('14:00'),
    }],
    workTypes: [{ workTypeId:'work-1' }],
  };
  beforeEach(() => {
    db = createMockDatabase();
    db.$transaction.mockImplementation(async (fn: any) => fn(db));
  });
  it('creates a shift type and maps day/time rules', async () => {
    db.store.findUnique.mockResolvedValue(store);
    db.shiftType.findUnique.mockResolvedValue(null);
    db.workType.count.mockResolvedValue(1);
    db.shiftType.create.mockResolvedValue(row as any);
    const result = await createShiftType(db, {
      storeId:'store-1', name:' Morning ',
      dayTimes:[{dayOfWeek:DayType.MONDAY,startTime:'10:00',endTime:'14:00'}], workTypeIds:['work-1'],
    });
    expect(result.workTypeIds).toEqual(['work-1']);
    expect(result.name).toBe('Morning');
    expect(result.dayTimes[0]).toEqual({dayOfWeek:'MONDAY', startTime:'10:00', endTime:'14:00'});
    expect(db.shiftType.create).toHaveBeenCalledWith(expect.objectContaining({
      data:expect.objectContaining({name:'Morning', dayTimes: {create:[expect.objectContaining({
        dayOfWeek:DayType.MONDAY, startTime:time('10:00'), endTime:time('14:00'),
      })]}}),
    }));
  });
  it('rejects duplicate store-specific shift type names', async () => {
    db.store.findUnique.mockResolvedValue(store);
    db.shiftType.findUnique.mockResolvedValue(row as any);
    await expect(createShiftType(db,{storeId:'store-1',name:'Morning',workTypeIds:['work-1']})).rejects.toBeInstanceOf(ConflictError);
  });
  it('rejects empty names', async () => {
    await expect(createShiftType(db,{storeId:'store-1',name:' ',workTypeIds:['work-1']})).rejects.toBeInstanceOf(ValidationError);
  });
  it('needs at least one allowed work type, from this store and not archived', async () => {
    db.store.findUnique.mockResolvedValue(store);
    db.shiftType.findUnique.mockResolvedValue(null);
    await expect(createShiftType(db,{storeId:'store-1',name:'Opening',workTypeIds:[]})).rejects.toThrow('Choose at least one work type that can work this shift.');
    db.workType.count.mockResolvedValue(0);
    await expect(createShiftType(db,{storeId:'store-1',name:'Opening',workTypeIds:['other-store']})).rejects.toThrow('Work types must belong to this store and not be archived.');
    expect(db.shiftType.create).not.toHaveBeenCalled();
  });
  it('replaces the allowed work types, but not while a template still uses a removed one', async () => {
    db.shiftType.findFirst.mockResolvedValue(row as any);
    db.workType.count.mockResolvedValue(1);
    db.weekShiftRequirement.findMany.mockResolvedValue([{ workType:{name:'Baker'}, weeklyTemplate:{name:'Standard week'} }] as any);
    await expect(updateShiftType(db,{storeId:'store-1',shiftTypeId:'shift-1',workTypeIds:['work-2']}))
      .rejects.toThrow('Remove the Baker slots on this shift from these templates first: Standard week.');
    db.weekShiftRequirement.findMany.mockResolvedValue([]);
    db.shiftType.update.mockResolvedValue({ ...row, workTypes:[{workTypeId:'work-2'}] } as any);
    const updated = await updateShiftType(db,{storeId:'store-1',shiftTypeId:'shift-1',workTypeIds:['work-2']});
    expect(db.shiftTypeWorkType.createMany).toHaveBeenCalledWith({ data:[{ storeId:'store-1', shiftTypeId:'shift-1', workTypeId:'work-2' }] });
    expect(updated.workTypeIds).toEqual(['work-2']);
  });
  it('rejects duplicate weekdays and invalid time ranges', () => {
    expect(()=>validateDayTimes([
      {dayOfWeek:DayType.MONDAY,startTime:'10:00',endTime:'14:00'},
      {dayOfWeek:DayType.MONDAY,startTime:'14:00',endTime:'18:00'},
    ])).toThrow(ValidationError);
    expect(()=>validateDayTimes([
      {dayOfWeek:DayType.TUESDAY,startTime:'18:00',endTime:'10:00'},
    ])).toThrow(ValidationError);
  });
  it('retrieves and lists shift types', async () => {
    db.shiftType.findFirst.mockResolvedValue(row as any);
    db.shiftType.findMany.mockResolvedValue([row as any]);
    expect((await getShiftType(db,{storeId:'store-1',shiftTypeId:'shift-1'})).id).toBe('shift-1');
    expect(await listShiftTypes(db,{storeId:'store-1'})).toHaveLength(1);
    expect(db.shiftType.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where:{storeId:'store-1',archived:false},
    }));
  });
  it('throws for missing shift types', async () => {
    db.shiftType.findFirst.mockResolvedValue(null);
    await expect(getShiftType(db,{storeId:'store-1',shiftTypeId:'missing'})).rejects.toBeInstanceOf(NotFoundError);
  });
  it('replaces weekday definitions transactionally', async () => {
    db.shiftType.findFirst.mockResolvedValue(row as any);
    db.shiftTypeDayTime.deleteMany.mockResolvedValue({count:1});
    db.shiftTypeDayTime.createMany.mockResolvedValue({count:1});
    db.shiftType.update.mockResolvedValue({...row,name:'Afternoon',dayTimes:[{
      ...row.dayTimes[0], startTime:time('14:00'), endTime:time('18:00'),
    }]} as any);
    const updated = await updateShiftType(db,{
      storeId:'store-1',shiftTypeId:'shift-1',name:'Afternoon',
      dayTimes:[{dayOfWeek:DayType.MONDAY,startTime:'14:00',endTime:'18:00'}],
    });
    expect(updated.name).toBe('Afternoon');
    expect(db.shiftTypeDayTime.deleteMany).toHaveBeenCalledWith({where:{shiftTypeId:'shift-1'}});
    expect(db.shiftTypeDayTime.createMany).toHaveBeenCalled();
  });
  it('archives instead of deleting', async () => {
    db.shiftType.findFirst.mockResolvedValue(row as any);
    db.shiftType.update.mockResolvedValue({...row,archived:true} as any);
    await deleteShiftType(db,{storeId:'store-1',shiftTypeId:'shift-1'});
    expect(db.shiftType.update).toHaveBeenCalledWith({where:{id:'shift-1'},data:{archived:true}});
  });
});
