import { CoverRequestStatus,CoverRequestType,Prisma } from '@prisma/client';
import { ConflictError } from '../../common/errors/conflict.error';
import { DatabaseClient } from '../../database/database-client.type';
import { ValidationError } from '../../common/errors/validation.error';
import { CoverRequestView } from './cover-request.types';
import { coverRequestInclude,mapCoverRequest } from './cover-request.mapper';
import { coverAlert } from '../../notifications/alerts';
import { createCoverEvent,validateNoExistingActiveRequest } from './cover-request.utils';
import { validateCoverRequest,ValidateCoverRequestInput } from './validate-cover-request.handler';
export async function createCoverRequest(db:DatabaseClient,input:ValidateCoverRequestInput):Promise<CoverRequestView>{
  await validateNoExistingActiveRequest(db,input.shiftAssignmentId);
  const preflight=await validateCoverRequest(db,input);
  if(!preflight.allowed)throw new ValidationError(preflight.reasons.join(' '));
  const status=input.coveringUserId?CoverRequestStatus.PENDING_USER:CoverRequestStatus.OPEN;
  try{return await db.$transaction(async tx=>{
    // The partial unique index cover_requests_one_active_per_assignment is the real guard against simultaneous creates.
    await validateNoExistingActiveRequest(tx,input.shiftAssignmentId);
    const request=await tx.coverRequest.create({data:{storeId:input.storeId,shiftAssignmentId:input.shiftAssignmentId,
      swapAssignmentId:input.requestType===CoverRequestType.SWAP?input.swapAssignmentId:null,
      requestingUserId:input.requestingUserId,coveringUserId:input.coveringUserId??null,requestType:input.requestType,status}});
    await createCoverEvent(tx,{storeId:input.storeId,coverRequestId:request.id,actorUserId:input.requestingUserId,eventType:'CREATED'});
    await coverAlert(tx,{kind:'SENT',request,actorUserId:input.requestingUserId});
    return mapCoverRequest(await tx.coverRequest.findUniqueOrThrow({where:{id:request.id},include:coverRequestInclude}));
  });}catch(e){
    if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==='P2002')
      throw new ConflictError('There is already an unresolved cover request for this assignment.');
    throw e;
  }
}
