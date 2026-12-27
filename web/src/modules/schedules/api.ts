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
