import { CoverRequestType, NotificationType, ScheduleStatus, UserType } from '@prisma/client';
import { DatabaseExecutor } from '../database/database-client.type';
import { Schedule } from '../domain/schedule.model';
import { localDate, localTime } from '../handlers/shared';
import { adminIds, memberIds, notify, personalShiftText, scheduleText, shiftLabel } from './notify';

/** The strict alert types, one function each. Admin-written messages live in the messages handler. */

/** "Monday 1 Dec, 11:00 AM to 3:00 PM (Staff)" for an assignment, or a fallback once it's gone. */
export async function describeAssignment(db: DatabaseExecutor, assignmentId: string | null): Promise<string> {
  if (!assignmentId) return 'a shift that was removed';
  const a = await db.shiftAssignment.findUnique({ where: { id: assignmentId }, include: { scheduleDay: true, workType: true } });
  if (!a) return 'a shift that was removed';
  return shiftLabel({ date: localDate(a.scheduleDay.date), startTime: localTime(a.startTime), endTime: localTime(a.endTime), workTypeName: a.workType.name });
}

export type CoverAlertKind = 'SENT' | 'ACCEPTED' | 'PENDING_APPROVAL' | 'APPROVED' | 'DECLINED' | 'REJECTED' | 'CLOSED';

interface CoverAlertRequest {
  id: string; storeId: string; requestType: CoverRequestType;
  shiftAssignmentId: string | null; requestingUserId: string; coveringUserId: string | null;
}

/**
 * Who hears about a cover request, by what happened:
 *  - SENT: the person asked (or, for an open request, everyone qualified who isn't already working that day) and the admins;
 *  - ACCEPTED / PENDING_APPROVAL / DECLINED: the requester and the admins;
 *  - APPROVED / REJECTED (admin decisions): the requester, the person covering and the admins;
 *  - CLOSED (an admin changed the requester's shift): the requester and the person asked.
 * Admins hear about every request even when the store doesn't require approval.
 */
export async function coverAlert(db: DatabaseExecutor, input: {
  kind: CoverAlertKind; request: CoverAlertRequest; actorUserId: string; shift?: string;
}): Promise<void> {
  const { kind, request } = input;
  const shift = input.shift ?? await describeAssignment(db, request.shiftAssignmentId);
  const people = await db.user.findMany({ where: { id: { in: [request.requestingUserId, request.coveringUserId].filter((x): x is string => Boolean(x)) } } });
  const name = (id: string | null) => people.find((p) => p.id === id)?.name ?? 'Someone';
  const requester = name(request.requestingUserId);
  const coverer = name(request.coveringUserId);
  const swap = request.requestType === CoverRequestType.SWAP ? 'swap' : 'cover';
  const admins = await adminIds(db, request.storeId);
  const data = { coverRequestId: request.id, kind };

  let type: NotificationType; let title: string; let body: string; let recipients: Array<string | null>;
  switch (kind) {
    case 'SENT': {
      let asked: Array<string | null> = [request.coveringUserId];
      if (!request.coveringUserId && request.shiftAssignmentId) {
        const a = await db.shiftAssignment.findUnique({ where: { id: request.shiftAssignmentId }, select: { workTypeId: true, scheduleDay: { select: { date: true } } } });
        const qualified = a ? (await db.storeUserWorkType.findMany({ where: { storeId: request.storeId, workTypeId: a.workTypeId, membership: { archivedAt: null } }, select: { userId: true } })).map((q) => q.userId) : [];
        // Not anyone with a published shift that day: they can't take it (accepting refuses them). Availability isn't considered.
        const busy = a && qualified.length ? new Set((await db.shiftAssignment.findMany({ where: { storeId: request.storeId, userId: { in: qualified },
          scheduleDay: { date: a.scheduleDay.date, scheduleWeek: { schedule: { status: ScheduleStatus.PUBLISHED } } } }, select: { userId: true } })).map((x) => x.userId)) : new Set();
        asked = qualified.filter((id) => !busy.has(id));
      }
      type = NotificationType.COVER_REQUEST_SENT;
      title = `Cover request: ${shift}`;
      body = request.coveringUserId
        ? `${requester} asked ${coverer} to ${swap} ${shift}.`
        : `${requester} is looking for someone to cover ${shift}. You're qualified and free that day, so you can take it.`;
      recipients = [...asked.filter((id) => id !== request.requestingUserId), ...admins];
      break;
    }
    case 'ACCEPTED':
      type = NotificationType.COVER_REQUEST_ACCEPTED; title = `Cover accepted: ${shift}`;
      body = `${coverer} accepted ${requester}'s ${swap} request for ${shift}.`;
      recipients = [request.requestingUserId, ...admins];
      break;
    case 'PENDING_APPROVAL':
      type = NotificationType.COVER_REQUEST_ACCEPTED; title = `Cover accepted, waiting for approval: ${shift}`;
      body = `${coverer} accepted ${requester}'s ${swap} request for ${shift}. An admin needs to approve it before the shift changes hands.`;
      recipients = [request.requestingUserId, ...admins];
      break;
    case 'APPROVED':
      type = NotificationType.COVER_REQUEST_APPROVED; title = `Cover approved: ${shift}`;
      body = `An admin approved ${coverer} covering ${requester}'s shift: ${shift}.`;
      recipients = [request.requestingUserId, request.coveringUserId, ...admins];
      break;
    case 'DECLINED':
      type = NotificationType.COVER_REQUEST_DECLINED; title = `Cover declined: ${shift}`;
      body = `${coverer} declined ${requester}'s ${swap} request for ${shift}.`;
      recipients = [request.requestingUserId, ...admins];
      break;
    case 'REJECTED':
      type = NotificationType.COVER_REQUEST_DECLINED; title = `Cover declined by an admin: ${shift}`;
      body = `An admin declined ${coverer} covering ${requester}'s shift: ${shift}. To try again, make a new request.`;
      recipients = [request.requestingUserId, request.coveringUserId, ...admins];
      break;
    case 'CLOSED':
      type = NotificationType.COVER_REQUEST_CLOSED; title = `Cover request closed: ${shift}`;
      body = `Your cover request for ${shift} was closed as a store admin has updated the affected schedule.`;
      recipients = [request.requestingUserId];
      if (request.coveringUserId) {
        await notify(db, { storeId: request.storeId, type, recipientUserIds: [request.coveringUserId], exceptUserId: input.actorUserId, data,
          title, body: `${requester}'s cover request for ${shift} was closed as a store admin has updated the affected schedule.` });
      }
      break;
  }
  await notify(db, { storeId: request.storeId, type, recipientUserIds: recipients, title, body, data, exceptUserId: input.actorUserId });
}

/**
 * Admins get the revision number, every revision note (newest first) and the whole schedule as text.
 * Everyone else gets the revision number and their own shifts.
 */
export async function schedulePublishedAlert(db: DatabaseExecutor, input: {
  storeId: string; scheduleId: string; revision: number; snapshot: Schedule; actorUserId: string;
}): Promise<void> {
  const first = input.snapshot.weeks[0]?.weekStartDate;
  const title = `Schedule published: revision ${input.revision}${first ? ` (week of ${first})` : ''}`;
  const data = { scheduleId: input.scheduleId, revision: input.revision };
  const revisions = await db.scheduleRevision.findMany({ where: { scheduleId: input.scheduleId }, orderBy: { number: 'desc' }, select: { number: true, note: true } });
  const notes = revisions.map((r) => `- Revision ${r.number}: ${r.note ?? '(no note)'}`).join('\n');
  const members = await db.storeUser.findMany({ where: { storeId: input.storeId, archivedAt: null }, include: { user: true } });
  const names = new Map(members.map((m) => [m.userId, m.user.name]));
  await notify(db, { storeId: input.storeId, type: NotificationType.SCHEDULE_PUBLISHED, title, data, exceptUserId: input.actorUserId,
    recipientUserIds: members.filter((m) => m.userType === UserType.ADMIN).map((m) => m.userId),
    body: `Revision ${input.revision} is now what employees see.\n\nRevision notes:\n${notes}\n\nSchedule:\n${scheduleText(input.snapshot, names)}` });
  for (const m of members.filter((x) => x.userType !== UserType.ADMIN && x.userId !== input.actorUserId)) {
    await notify(db, { storeId: input.storeId, type: NotificationType.SCHEDULE_PUBLISHED, title, data, recipientUserIds: [m.userId],
      body: `Revision ${input.revision} of the schedule is out.\n\nYour shifts:\n${personalShiftText(input.snapshot, m.userId)}` });
  }
}

/** Opening a period asks everyone; reminders go to the people chosen (callers pass those who haven't answered). */
export async function availabilityAlert(db: DatabaseExecutor, input: {
  storeId: string; period: { id: string; startDate: Date; endDate: Date }; actorUserId: string; reminderFor?: string[];
}): Promise<string[]> {
  const range = `${localDate(input.period.startDate)} to ${localDate(input.period.endDate)}`;
  const reminder = Boolean(input.reminderFor);
  return notify(db, {
    storeId: input.storeId,
    type: reminder ? NotificationType.AVAILABILITY_REMINDER : NotificationType.AVAILABILITY_REQUESTED,
    recipientUserIds: input.reminderFor ?? await memberIds(db, input.storeId),
    exceptUserId: input.actorUserId,
    title: reminder ? `Reminder: send your availability for ${range}` : `Availability requested: ${range}`,
    body: reminder
      ? `You haven't sent your availability for ${range} yet. Please send it in the app so you can be scheduled.`
      : `Please tell us when you can work from ${range}. Send your availability in the app.`,
    data: { availabilityPeriodId: input.period.id },
  });
}
