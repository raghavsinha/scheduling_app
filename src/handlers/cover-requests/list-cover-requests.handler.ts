import { CoverRequestStatus,CoverRequestType,ScheduleStatus } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { CoverRequestView } from './cover-request.types';
import { coverRequestInclude,mapCoverRequest } from './cover-request.mapper';
import { validateActiveStoreUser,validateAdmin } from './cover-request.utils';
export interface ListCoverRequestsInput {storeId:string;actorUserId:string;mode:'MY_REQUESTS'|'AVAILABLE'|'ADMIN';status?:CoverRequestStatus;requestType?:CoverRequestType;}
export async function listCoverRequests(db:DatabaseClient,input:ListCoverRequestsInput):Promise<CoverRequestView[]>{
  await validateActiveStoreUser(db,input.storeId,input.actorUserId);
  if(input.mode==='ADMIN')await validateAdmin(db,input.storeId,input.actorUserId);
  // Open shifts to pick up: only those for a role the viewer is qualified for (nobody else can take them)...
  const roles=input.mode==='AVAILABLE'?(await db.storeUserWorkType.findMany({where:{storeId:input.storeId,userId:input.actorUserId},select:{workTypeId:true}})).map(q=>q.workTypeId):[];
  const where={storeId:input.storeId,...(input.status?{status:input.status}:{}),...(input.requestType?{requestType:input.requestType}:{}),
    ...(input.mode==='MY_REQUESTS'?{OR:[{requestingUserId:input.actorUserId},{coveringUserId:input.actorUserId}]}:
      input.mode==='AVAILABLE'?{status:CoverRequestStatus.OPEN,requestType:CoverRequestType.COVER,requestingUserId:{not:input.actorUserId},assignment:{workTypeId:{in:roles}}}:{})};
  const requests=await db.coverRequest.findMany({where,include:{...coverRequestInclude,assignment:{select:{scheduleDay:{select:{date:true}}}}},orderBy:{createdAt:'desc'}});
  if(input.mode!=='AVAILABLE'||!requests.length) return requests.map(mapCoverRequest);
  // ...and not on a day the viewer already works (published): they couldn't take it. Availability isn't considered.
  const day=(r:typeof requests[number])=>r.assignment?.scheduleDay.date.toISOString().slice(0,10);
  const worked=new Set((await db.shiftAssignment.findMany({where:{storeId:input.storeId,userId:input.actorUserId,
    scheduleDay:{date:{in:requests.flatMap(r=>r.assignment?[r.assignment.scheduleDay.date]:[])},scheduleWeek:{schedule:{status:ScheduleStatus.PUBLISHED}}}},
    select:{scheduleDay:{select:{date:true}}}})).map(a=>a.scheduleDay.date.toISOString().slice(0,10)));
  return requests.filter(r=>!worked.has(day(r)??'')).map(mapCoverRequest);
}
