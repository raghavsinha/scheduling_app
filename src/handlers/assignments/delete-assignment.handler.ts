import { DatabaseClient, TransactionClient } from '../../database/database-client.type';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ConflictError } from '../../common/errors/conflict.error';
import { lockScheduleOfDay } from '../shared';
import { closeCoverRequestsForShifts } from '../cover-requests/cover-request.utils';
import { assertUnchangedSince, getEditableScheduleDay, validateAdminActor } from './assignment-validation.utils';
export interface DeleteAssignmentInput { storeId: string; assignmentId: string; actorUserId: string; expectedUpdatedAt?: string }
export async function deleteAssignment(db: DatabaseClient, input: DeleteAssignmentInput):Promise<void> {
  await db.$transaction((tx) => deleteAssignmentInTx(tx, input));
}

/**
 * The body of deleteAssignment, for callers that already hold a transaction (the batch).
 * Its unresolved cover request is closed (requester told); past requests keep their history.
 */
export async function deleteAssignmentInTx(db: TransactionClient, input: DeleteAssignmentInput):Promise<void> {
  const a = await db.shiftAssignment.findFirst({where:{id:input.assignmentId,storeId:input.storeId}});
  if(!a) throw new NotFoundError('Assignment not found.');
  await lockScheduleOfDay(db,input.storeId,a.scheduleDayId); // blocks publish until commit
  await getEditableScheduleDay(db,input.storeId,a.scheduleDayId);
  await validateAdminActor(db,input.storeId,input.actorUserId);
  const prior = await db.shiftAssignment.findUniqueOrThrow({where:{id:a.id}});
  assertUnchangedSince(prior.updatedAt,input.expectedUpdatedAt);
  await closeCoverRequestsForShifts(db,{storeId:input.storeId,assignmentIds:[a.id],actorUserId:input.actorUserId});
  const deleted = await db.shiftAssignment.deleteMany({where:{id:a.id,updatedAt:prior.updatedAt}});
  if(deleted.count!==1) throw new ConflictError('This shift was changed by someone else. Reload to see the latest version.');
}
