import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { unwrap } from '@/lib/api';
import { formatRange } from '@/lib/dates';

export const scheduleKeys = { all: (storeId: string) => ['schedules', storeId] as const };

/** The store's schedules, newest first. Without archived ones unless asked. */
export function useSchedules(archived = false) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...scheduleKeys.all(storeId), { archived }],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/schedules', { params: { path: { storeId }, query: archived ? { status: 'ARCHIVED' } : {} } })),
  });
}
export type Schedule = NonNullable<ReturnType<typeof useSchedules>['data']>[number];
export type WeekRequest = { weekStartDate: string; weeklyTemplateId?: string | null; copyFromWeekId?: string | null };

export type Day = Schedule['weeks'][number]['days'][number];
export type Assignment = Day['assignments'][number];

export function useSchedule(scheduleId: string) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...scheduleKeys.all(storeId), 'one', scheduleId],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/schedules/{scheduleId}', { params: { path: { storeId, scheduleId } } })),
  });
}

/** Create, delete, archive and unarchive; each refreshes every schedule query in the store. */
export function useScheduleActions() {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: scheduleKeys.all(storeId) });
  const path = (scheduleId: string) => ({ params: { path: { storeId, scheduleId } } });
  return {
    create: useMutation({ onSuccess, mutationFn: (weeks: WeekRequest[]) => unwrap(api.POST('/stores/{storeId}/schedules', { params: { path: { storeId } }, body: { weeks } })) }),
    remove: useMutation({ onSuccess, mutationFn: (id: string) => unwrap(api.DELETE('/stores/{storeId}/schedules/{scheduleId}', path(id))) }),
    archive: useMutation({ onSuccess, mutationFn: (id: string) => unwrap(api.POST('/stores/{storeId}/schedules/{scheduleId}/archive', path(id))) }),
    unarchive: useMutation({ onSuccess, mutationFn: (id: string) => unwrap(api.POST('/stores/{storeId}/schedules/{scheduleId}/unarchive', path(id))) }),
  };
}

/** First and last date a schedule covers, or undefined when it has no weeks (they can all be removed). */
export function scheduleSpan(s: Pick<Schedule, 'weeks'>) {
  const days = s.weeks.flatMap((w) => w.days.map((d) => d.date)).sort();
  return days.length ? { start: days[0], end: days[days.length - 1] } : undefined;
}
/** "5 Jan – 1 Feb", or "No weeks" for an empty schedule. */
export function scheduleRange(s: Pick<Schedule, 'weeks'>) {
  const span = scheduleSpan(s);
  return span ? formatRange(span.start, span.end) : 'No weeks';
}
export const unfilled = (s: Pick<Schedule, 'weeks'>) => s.weeks.flatMap((w) => w.days.flatMap((d) => d.assignments)).filter((a) => !a.userId).length;

/** What the validation check found: errors and warnings, never a gate. */
export function useValidation(scheduleId: string) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...scheduleKeys.all(storeId), 'validation', scheduleId],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/schedules/{scheduleId}/validation', { params: { path: { storeId, scheduleId } } })),
  });
}
export type Issue = NonNullable<ReturnType<typeof useValidation>['data']>['errors'][number];

/** Who can take a slot, with stars and reasons. */
export function useEligibility(assignmentId: string | undefined) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    enabled: Boolean(assignmentId),
    queryKey: [...scheduleKeys.all(storeId), 'eligibility', assignmentId],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/assignments/{assignmentId}/eligibility', { params: { path: { storeId, assignmentId: assignmentId! } } })),
  });
}
export type Candidate = NonNullable<ReturnType<typeof useEligibility>['data']>[number];

export function useRevisions(scheduleId: string) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...scheduleKeys.all(storeId), 'revisions', scheduleId],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/schedules/{scheduleId}/revisions', { params: { path: { storeId, scheduleId } } })),
  });
}

type SlotBody = { userId?: string | null; workTypeId?: string; shiftTypeId?: string | null; startTime?: string; endTime?: string };
/** Every builder edit saves straight away; each refreshes the schedule, its validation and eligibility. */
export function useBuilderActions(scheduleId: string, onSaved: () => void) {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const onSuccess = () => { onSaved(); return queryClient.invalidateQueries({ queryKey: scheduleKeys.all(storeId) }); };
  const schedule = { params: { path: { storeId, scheduleId } } };
  return {
    update: useMutation({ onSuccess, mutationFn: ({ slot, ...body }: SlotBody & { slot: Assignment }) =>
      unwrap(api.PATCH('/stores/{storeId}/assignments/{assignmentId}', { params: { path: { storeId, assignmentId: slot.id } }, body: { ...body, expectedUpdatedAt: slot.updatedAt } })) }),
    add: useMutation({ onSuccess, mutationFn: ({ scheduleDayId, ...body }: Required<Pick<SlotBody, 'workTypeId' | 'startTime' | 'endTime'>> & SlotBody & { scheduleDayId: string }) =>
      unwrap(api.POST('/stores/{storeId}/schedule-days/{scheduleDayId}/assignments', { params: { path: { storeId, scheduleDayId } }, body })) }),
    remove: useMutation({ onSuccess, mutationFn: (slot: Assignment) =>
      unwrap(api.DELETE('/stores/{storeId}/assignments/{assignmentId}', { params: { path: { storeId, assignmentId: slot.id }, query: { expectedUpdatedAt: slot.updatedAt } } })) }),
    saveNote: useMutation({ onSuccess, mutationFn: (draftNote: string | null) =>
      unwrap(api.PATCH('/stores/{storeId}/schedules/{scheduleId}', { ...schedule, body: { draftNote } })) }),
    publish: useMutation({ onSuccess, mutationFn: (note: string | null) =>
      unwrap(api.POST('/stores/{storeId}/schedules/{scheduleId}/publish', { ...schedule, body: { note } })) }),
    batch: useMutation({ onSuccess, mutationFn: (body: { deletes: Array<{ assignmentId: string; expectedUpdatedAt: string }>; updates: Array<SlotBody & { assignmentId: string; expectedUpdatedAt: string }>; creates: Array<SlotBody & { scheduleDayId: string; workTypeId: string; startTime: string; endTime: string }> }) =>
      unwrap(api.POST('/stores/{storeId}/schedules/{scheduleId}/assignments/batch', { ...schedule, body })) }),
    addWeek: useMutation({ onSuccess, mutationFn: (week: WeekRequest) =>
      unwrap(api.POST('/stores/{storeId}/schedules/{scheduleId}/weeks', { ...schedule, body: week })) }),
  };
}
