import { ScheduleStatus } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { NotFoundError } from '../../common/errors/not-found.error';
import { EligibilityCandidate } from './schedule-builder.types';
import { availabilitySignals,loadAvailability,overlaps } from './schedule-builder.utils';

export async function getAssignmentEligibility(db:DatabaseClient,input:{storeId:string;assignmentId:string}):Promise<EligibilityCandidate[]> {
  const assignment=await db.shiftAssignment.findFirst({where:{id:input.assignmentId,storeId:input.storeId},include:{scheduleDay:{include:{scheduleWeek:true}}}});
  if(!assignment) throw new NotFoundError('Assignment not found.');
  const [members,qualifications,otherAssignments]=await Promise.all([
    db.storeUser.findMany({where:{storeId:input.storeId,archivedAt:null},include:{user:true}}),
    db.storeUserWorkType.findMany({where:{storeId:input.storeId,workTypeId:assignment.workTypeId}}),
    db.shiftAssignment.findMany({where:{storeId:input.storeId,scheduleDay:{date:assignment.scheduleDay.date,scheduleWeek:{scheduleId:assignment.scheduleDay.scheduleWeek.scheduleId}},userId:{not:null},id:{not:assignment.id}}}),
  ]);
  // Best-fit history: who worked this weekday and shift in published schedules over the previous 8 weeks.
  const since=new Date(assignment.scheduleDay.date); since.setUTCDate(since.getUTCDate()-56);
  const [history,thisWeek]=await Promise.all([
    assignment.shiftTypeId?db.shiftAssignment.findMany({where:{storeId:input.storeId,userId:{not:null},shiftTypeId:assignment.shiftTypeId,
      scheduleDay:{dayOfWeek:assignment.scheduleDay.dayOfWeek,date:{gte:since,lt:assignment.scheduleDay.date},scheduleWeek:{schedule:{status:ScheduleStatus.PUBLISHED}}}},select:{userId:true}}):Promise.resolve([]),
    db.shiftAssignment.findMany({where:{scheduleDay:{scheduleWeekId:assignment.scheduleDay.scheduleWeekId},userId:{not:null},id:{not:assignment.id}},select:{userId:true}}),
  ]);
  const tally=(rows:Array<{userId:string|null}>,userId:string)=>rows.filter(r=>r.userId===userId).length;
  const qualified=new Set(qualifications.map(q=>q.userId));
  return Promise.all(members.map(async m=>{
    const hasQualification=qualified.has(m.userId);
    const conflicting=otherAssignments.some(other=>other.userId===m.userId&&overlaps(other.startTime,other.endTime,assignment.startTime,assignment.endTime));
    const submission=await loadAvailability(db,input.storeId,m.userId,assignment.scheduleDay.date);
    const availability=availabilitySignals(submission,assignment.scheduleDay.date,assignment.startTime,assignment.endTime,assignment.scheduleDay.dayOfWeek,assignment.shiftTypeId);
    const reasons:EligibilityCandidate['reasons']=[];
    if(!hasQualification) reasons.push('NOT_QUALIFIED');
    if(conflicting) reasons.push('OVERLAPPING_ASSIGNMENT');
    // Availability/preference are advisory, not assignment blockers.
    if(!availability.available) reasons.push('OUTSIDE_AVAILABILITY');
    const eligible=hasQualification&&!conflicting;
    // Stars, one each: prefers this shift; usually works it (2+ times in 8 weeks); still under the most shifts they asked for this week (or the fewest, if they set only that).
    const cap=submission?.preferredMaxShifts ?? submission?.preferredMinShifts ?? null;
    const score=!eligible||!availability.available?0:
      Number(availability.hasSubmission&&availability.preferred&&(submission?.shiftPreferences.length??0)>0)+
      Number(tally(history,m.userId)>=2)+
      Number(cap!==null&&tally(thisWeek,m.userId)<cap);
    return {userId:m.userId,name:m.user.name,email:m.user.email,phoneNumber:m.user.phoneNumber,qualified:hasQualification,available:availability.available,preferred:availability.preferred,overlapping:conflicting,eligible,score,preferredMinShifts:submission?.preferredMinShifts??null,preferredMaxShifts:submission?.preferredMaxShifts??null,reasons};
  }));
}
