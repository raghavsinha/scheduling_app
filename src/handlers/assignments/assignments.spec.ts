import { UserType, ScheduleStatus } from '@prisma/client';
import { createMockDatabase } from '../../test/database.mock';
import { ValidationError } from '../../common/errors/validation.error';
import { ConflictError } from '../../common/errors/conflict.error';
import { createAssignment } from './create-assignment.handler';
import { updateAssignment } from './update-assignment.handler';
import { deleteAssignment } from './delete-assignment.handler';
import { validateShiftType } from './assignment-validation.utils';

const at = (h: string) => new Date(`1970-01-01T${h}:00.000Z`);
const day = { id:'day',storeId:'store',date:new Date('2035-09-03T00:00:00Z'),
  scheduleWeek:{scheduleId:'schedule',schedule:{status:ScheduleStatus.DRAFT}} };
const membership={storeId:'store',userId:'admin',userType:UserType.ADMIN,archivedAt:null};
const assignment={id:'assignment',storeId:'store',scheduleDayId:'day',userId:'employee',workTypeId:'work',shiftTypeId:null,startTime:at('10:00'),endTime:at('14:00')};

describe('Assignment handlers',()=>{
  let db: ReturnType<typeof createMockDatabase>;
  beforeEach(()=>{
    db=createMockDatabase();
    db.$transaction.mockImplementation((async (cb:any)=>cb(db)) as any);
    db.scheduleDay.findFirst.mockResolvedValue(day as any);
    db.storeUser.findUnique.mockResolvedValue(membership as any);
    db.workType.findFirst.mockResolvedValue({id:'work'} as any);
    db.storeUserWorkType.findFirst.mockResolvedValue({userId:'employee'} as any);
    db.shiftAssignment.findFirst.mockResolvedValue(null);
    db.schedule.findUniqueOrThrow.mockResolvedValue({status:ScheduleStatus.DRAFT,publishedBy:null,createdBy:'admin',_count:{revisions:0}} as any);
    db.coverRequest.findMany.mockResolvedValue([]);
  });
  it('creates an unassigned shift slot',async()=>{
    db.shiftAssignment.create.mockResolvedValue({ ...assignment, userId:null,
      workType:{id:'work',storeId:'store',name:'Teamaker',description:null,displayOrder:0,archived:false},shiftType:null,
      assignedBy:'admin',createdAt:new Date(),updatedAt:new Date()} as any);
    const a=await createAssignment(db,{storeId:'store',scheduleDayId:'day',actorUserId:'admin',workTypeId:'work',startTime:'10:00',endTime:'14:00'});
    expect(a.userId).toBeNull();
    expect(db.storeUserWorkType.findFirst).not.toHaveBeenCalled();
  });

  it('keeps a client-chosen id, so the builder can refer to a slot before its save returns',async()=>{
    db.shiftAssignment.create.mockResolvedValue({ ...assignment, userId:null,
      workType:{id:'work',storeId:'store',name:'Teamaker',description:null,displayOrder:0,archived:false},shiftType:null,
      assignedBy:'admin',createdAt:new Date(),updatedAt:new Date()} as any);
    await createAssignment(db,{id:'0e0e0e0e-0000-4000-8000-000000000001',storeId:'store',scheduleDayId:'day',actorUserId:'admin',workTypeId:'work',startTime:'10:00',endTime:'14:00'});
    expect(db.shiftAssignment.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({id:'0e0e0e0e-0000-4000-8000-000000000001'})}));
  });
  it('saves a rule-breaking assignment (unqualified, overlapping): validation reports it instead',async()=>{
    db.storeUser.findUnique.mockResolvedValueOnce(membership as any).mockResolvedValueOnce({ ...membership,userId:'employee',userType:UserType.EMPLOYEE} as any);
    db.storeUserWorkType.findFirst.mockResolvedValue(null);
    db.shiftAssignment.findFirst.mockResolvedValue({id:'other'} as any);
    db.shiftAssignment.create.mockResolvedValue({...assignment,workType:{id:'work',storeId:'store',name:'Teamaker',description:null,displayOrder:0,archived:false},shiftType:null,assignedBy:'admin',createdAt:new Date(),updatedAt:new Date()} as any);
    await createAssignment(db,{storeId:'store',scheduleDayId:'day',actorUserId:'admin',userId:'employee',workTypeId:'work',startTime:'10:00',endTime:'14:00'});
    expect(db.shiftAssignment.create).toHaveBeenCalled();
  });
  it('still refuses someone who is not an active member',async()=>{
    db.storeUser.findUnique.mockResolvedValueOnce(membership as any).mockResolvedValueOnce(null);
    await expect(createAssignment(db,{storeId:'store',scheduleDayId:'day',actorUserId:'admin',userId:'stranger',workTypeId:'work',startTime:'10:00',endTime:'14:00'})).rejects.toThrow();
    expect(db.shiftAssignment.create).not.toHaveBeenCalled();
  });
  it('blocks editing an archived schedule',async()=>{
    db.shiftAssignment.findFirst.mockResolvedValue(assignment as any);
    db.scheduleDay.findFirst.mockResolvedValue({...day,scheduleWeek:{...day.scheduleWeek,schedule:{status:ScheduleStatus.ARCHIVED}}} as any);
    await expect(updateAssignment(db,{storeId:'store',assignmentId:'assignment',actorUserId:'admin',userId:null})).rejects.toBeInstanceOf(ValidationError);
  });
  it('rejects a stale edit (version check)',async()=>{
    const updatedAt=new Date('2035-01-01T10:00:00.000Z');
    db.shiftAssignment.findFirst.mockResolvedValue({...assignment,updatedAt} as any);
    db.shiftAssignment.findUniqueOrThrow.mockResolvedValue({...assignment,updatedAt} as any);
    await expect(updateAssignment(db,{storeId:'store',assignmentId:'assignment',actorUserId:'admin',userId:null,expectedUpdatedAt:'2035-01-01T09:00:00.000Z'})).rejects.toBeInstanceOf(ConflictError);
    expect(db.shiftAssignment.updateMany).not.toHaveBeenCalled();
  });
  it('closes the shift\'s unresolved cover request, then deletes it',async()=>{
    const updatedAt=new Date();
    db.shiftAssignment.findFirst.mockResolvedValue({...assignment,updatedAt} as any);
    db.shiftAssignment.findUniqueOrThrow.mockResolvedValue({...assignment,updatedAt} as any);
    db.coverRequest.findMany.mockResolvedValue([{id:'cover',storeId:'store',shiftAssignmentId:'assignment',requestingUserId:'employee',coveringUserId:null,requestType:'COVER'}] as any);
    db.coverRequest.updateMany.mockResolvedValue({count:1});
    db.user.findMany.mockResolvedValue([]);db.storeUser.findMany.mockResolvedValue([{userId:'employee'}] as any);
    db.shiftAssignment.deleteMany.mockResolvedValue({count:1});
    await deleteAssignment(db,{storeId:'store',assignmentId:'assignment',actorUserId:'admin'});
    expect(db.coverRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:'CANCELLED'})}));
    expect((db.notification.createMany.mock.calls[0][0] as any).data[0]).toEqual(expect.objectContaining({recipientUserId:'employee',type:'COVER_REQUEST_CLOSED'}));
    expect(db.coverRequest.updateMany.mock.invocationCallOrder[0]).toBeLessThan(db.shiftAssignment.deleteMany.mock.invocationCallOrder[0]);
  });
  it('only refuses archived or foreign shift types: allowed roles are a validation issue',async()=>{
    const db=createMockDatabase();
    db.shiftType.findFirst.mockResolvedValue(null);
    await expect(validateShiftType(db,'store','gone')).rejects.toThrow('Shift type does not belong to this store or is archived.');
    db.shiftType.findFirst.mockResolvedValue({id:'opening'} as any);
    await expect(validateShiftType(db,'store','opening')).resolves.toEqual({id:'opening'});
    expect(db.shiftTypeWorkType.findUnique).not.toHaveBeenCalled();
  });
});
