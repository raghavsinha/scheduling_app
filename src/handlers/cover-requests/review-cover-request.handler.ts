import { CoverRequestStatus } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { ConflictError } from '../../common/errors/conflict.error';
import { NotFoundError } from '../../common/errors/not-found.error';
import { lockCoverRequest,lockMembers } from '../shared';
import { coverAlert } from '../../notifications/alerts';
import { CoverRequestView } from './cover-request.types';
import { coverRequestInclude,mapCoverRequest } from './cover-request.mapper';
import { createCoverEvent,validateAdmin } from './cover-request.utils';
import { applyHandover,lockForHandover,validateHandover } from './cover-handover.utils';

/** An admin approves an accepted request (stores that require approval): the checks run again, then the shift changes hands. */
export async function approveCoverRequest(db:DatabaseClient,input:{storeId:string;coverRequestId:string;actorUserId:string}):Promise<CoverRequestView>{
  await validateAdmin(db,input.storeId,input.actorUserId);
  return db.$transaction(async tx=>{
    const request=await lockForHandover(tx,input.storeId,input.coverRequestId);
    if(request.status!==CoverRequestStatus.PENDING_ADMIN||!request.coveringUserId)throw new ConflictError('Cover request is not waiting for approval.');
    await lockMembers(tx,input.storeId,[request.coveringUserId,request.requestingUserId]);
    const checked=await validateHandover(tx,request,request.coveringUserId);
    const claimed=await tx.coverRequest.updateMany({where:{id:request.id,status:CoverRequestStatus.PENDING_ADMIN},data:{status:CoverRequestStatus.ACCEPTED,resolvedAt:new Date()}});
    if(claimed.count!==1)throw new ConflictError('Cover request was already changed.');
    await applyHandover(tx,request,request.coveringUserId,checked);
    await createCoverEvent(tx,{storeId:input.storeId,coverRequestId:request.id,actorUserId:input.actorUserId,eventType:'APPROVED'});
    await coverAlert(tx,{kind:'APPROVED',request,actorUserId:input.actorUserId});
    return mapCoverRequest(await tx.coverRequest.findUniqueOrThrow({where:{id:request.id},include:coverRequestInclude}));
  });
}

/** An admin rejects an accepted request. It counts as declined: the requester redirects, reopens or cancels it. */
export async function rejectCoverRequest(db:DatabaseClient,input:{storeId:string;coverRequestId:string;actorUserId:string}):Promise<CoverRequestView>{
  await validateAdmin(db,input.storeId,input.actorUserId);
  return db.$transaction(async tx=>{
    await lockCoverRequest(tx,input.coverRequestId);
    const request=await tx.coverRequest.findFirst({where:{id:input.coverRequestId,storeId:input.storeId}});
    if(!request)throw new NotFoundError('Cover request not found.');
    const claimed=await tx.coverRequest.updateMany({where:{id:request.id,status:CoverRequestStatus.PENDING_ADMIN},data:{status:CoverRequestStatus.DECLINED}});
    if(claimed.count!==1)throw new ConflictError('Cover request is not waiting for approval.');
    await createCoverEvent(tx,{storeId:input.storeId,coverRequestId:request.id,actorUserId:input.actorUserId,eventType:'REJECTED'});
    await coverAlert(tx,{kind:'REJECTED',request,actorUserId:input.actorUserId});
    return mapCoverRequest(await tx.coverRequest.findUniqueOrThrow({where:{id:request.id},include:coverRequestInclude}));
  });
}
