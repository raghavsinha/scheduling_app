import { ScheduleStatus, UserType } from '@prisma/client';
import { DatabaseClient } from '../../database/database-client.type';
import { Schedule } from '../../domain/schedule.model';
import { NotFoundError } from '../../common/errors/not-found.error';
import { ValidationError } from '../../common/errors/validation.error';
import { lockSchedule, requireMembership } from '../shared';
import { schedulePublishedAlert } from '../../notifications/alerts';
import { mapSchedule, scheduleInclude } from './schedule.mapper';
import { createRevision } from './revision.utils';

/**
 * Releases the working copy to non-admins as the next revision. Never blocked by validation
 * warnings, and the schedule stays editable afterwards. The note defaults to the autosaved draft note.
 */
export async function publishSchedule(
  db: DatabaseClient,
  input: { storeId: string; scheduleId: string; publishedBy: string; note?: string | null },
): Promise<Schedule> {
  const membership = await requireMembership(db, input.storeId, input.publishedBy);
  if (membership.userType !== UserType.ADMIN) {
    throw new ValidationError('Only an active store admin may publish schedules.');
  }
  return db.$transaction(async (tx) => {
    // Waits for in-flight edits (they hold share locks), and holds new ones off until the snapshot is taken.
    await lockSchedule(tx, input.storeId, input.scheduleId, 'update');
    const schedule = await tx.schedule.findFirst({
      where: { id: input.scheduleId, storeId: input.storeId },
    });
    if (!schedule) throw new NotFoundError('Schedule not found.');
    if (schedule.status === ScheduleStatus.ARCHIVED) {
      throw new ValidationError('Archived schedules cannot be published.');
    }
    const note = (input.note === undefined ? schedule.draftNote : input.note)?.trim() || null;
    const { revision, body } = await createRevision(tx, { scheduleId: schedule.id, publishedBy: input.publishedBy, note });
    await tx.schedule.update({
      where: { id: schedule.id },
      data: { status: ScheduleStatus.PUBLISHED, publishedBy: input.publishedBy, publishedAt: revision.publishedAt, draftNote: null },
    });
    await schedulePublishedAlert(tx, { storeId: input.storeId, scheduleId: schedule.id, revision: revision.number, snapshot: { ...body, draftNote: null, revision: null, hasUnpublishedChanges: false }, actorUserId: input.publishedBy });
    return mapSchedule(await tx.schedule.findUniqueOrThrow({ where: { id: schedule.id }, include: scheduleInclude }));
  });
}
