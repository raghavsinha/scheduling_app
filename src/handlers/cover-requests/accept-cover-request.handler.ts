import { CoverRequestStatus,CoverRequestType } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { ConflictError } from '../../common/errors/conflict.error';
import { ValidationError } from '../../common/errors/validation.error';
import { lockMembers } from '../shared';
import { coverAlert } from '../../notifications/alerts';
import { CoverRequestView } from './cover-request.types';
import { coverRequestInclude,mapCoverRequest } from './cover-request.mapper';
import { createCoverEvent } from './cover-request.utils';
import { applyHandover,lockForHandover,validateHandover } from './cover-handover.utils';

/**
 * An employee takes the request. If the store requires approval, it waits as PENDING_ADMIN and
 * nothing moves yet; otherwise the shift changes hands now, in the working copy and the release.
 */
export async function acceptCoverRequest(db:DatabaseClient,input:{storeId:string;coverRequestId:string;actorUserId:string}):Promise<CoverRequestView>{
  return db.$transaction(async tx=>{
    // Lock schedules, then the request, then both employees whose shifts change, before reading any shifts:
    // concurrent accepts, edits and publishes touching the same shifts then see each other's committed changes.
    const request=await lockForHandover(tx,input.storeId,input.coverRequestId);
    if(request.status!==CoverRequestStatus.OPEN&&request.status!==CoverRequestStatus.PENDING_USER)throw new ConflictError('Cover request is not available.');
    if(input.actorUserId===request.requestingUserId)throw new ValidationError('Requester cannot accept their own request.');
    if(request.coveringUserId&&request.coveringUserId!==input.actorUserId)throw new ValidationError('Cover request is directed to a different employee.');
    if(request.requestType===CoverRequestType.SWAP&&(request.status!==CoverRequestStatus.PENDING_USER||request.coveringUserId!==input.actorUserId))
      throw new ValidationError('A swap must be directed to the employee who owns the target shift.');
    await lockMembers(tx,input.storeId,[input.actorUserId,request.requestingUserId]);
    const checked=await validateHandover(tx,request,input.actorUserId);
    const store=await tx.store.findUniqueOrThrow({where:{id:input.storeId}});
    const approval=store.coverApprovalRequired;
    const claimed=await tx.coverRequest.updateMany({where:{id:request.id,status:request.status,coveringUserId:request.coveringUserId},
      data:approval?{status:CoverRequestStatus.PENDING_ADMIN,coveringUserId:input.actorUserId}
        :{status:CoverRequestStatus.ACCEPTED,coveringUserId:input.actorUserId,resolvedAt:new Date()}});
    if(claimed.count!==1)throw new ConflictError('Cover request was already claimed.');
    if(!approval)await applyHandover(tx,request,input.actorUserId,checked);
    await createCoverEvent(tx,{storeId:input.storeId,coverRequestId:request.id,actorUserId:input.actorUserId,eventType:approval?'ACCEPTED_PENDING_APPROVAL':'ACCEPTED'});
    await coverAlert(tx,{kind:approval?'PENDING_APPROVAL':'ACCEPTED',request:{...request,coveringUserId:input.actorUserId},actorUserId:input.actorUserId});
    return mapCoverRequest(await tx.coverRequest.findUniqueOrThrow({where:{id:request.id},include:coverRequestInclude}));
  });
}
