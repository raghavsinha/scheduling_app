/**
 * Store data several modules read (team, setup, and later availability and the builder). One query
 * key per list, so a change made on one screen refreshes the others.
 */
import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from './store';
import { unwrap } from '@/lib/api';

export const storeKeys = {
  members: (storeId: string) => ['members', storeId] as const,
  workTypes: (storeId: string) => ['work-types', storeId] as const,
  shiftTypes: (storeId: string) => ['shift-types', storeId] as const,
  templates: (storeId: string) => ['weekly-templates', storeId] as const,
  availability: (storeId: string) => ['availability', storeId] as const,
};

export function useMembers(includeArchived = false) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...storeKeys.members(storeId), { includeArchived }],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/members', { params: { path: { storeId }, query: includeArchived ? { includeArchived: 'true' } : {} } })),
  });
}

export function useWorkTypes(includeArchived = false) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...storeKeys.workTypes(storeId), { includeArchived }],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/work-types', { params: { path: { storeId }, query: includeArchived ? { includeArchived: 'true' } : {} } })),
  });
}

export function useShiftTypes(includeArchived = false) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...storeKeys.shiftTypes(storeId), { includeArchived }],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/shift-types', { params: { path: { storeId }, query: includeArchived ? { includeArchived: 'true' } : {} } })),
  });
}

/** Weekly templates (archived ones only when asked). */
export function useTemplates(includeArchived = false) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...storeKeys.templates(storeId), { includeArchived }],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/weekly-templates', { params: { path: { storeId }, query: includeArchived ? { includeArchived: 'true' } : {} } })),
  });
}
/** Every availability period, newest first. */
export function usePeriods() {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...storeKeys.availability(storeId), 'periods'],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/availability-periods', { params: { path: { storeId } } })),
  });
}

/** A period's submissions: everyone's for admins, only your own for employees (the API filters). */
export function useSubmissions(availabilityPeriodId: string | undefined) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...storeKeys.availability(storeId), 'submissions', availabilityPeriodId],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/availability-periods/{availabilityPeriodId}/submissions', { params: { path: { storeId, availabilityPeriodId: availabilityPeriodId! } } })),
    enabled: !!availabilityPeriodId,
  });
}

export type Member = NonNullable<ReturnType<typeof useMembers>['data']>[number];
export type WorkType = NonNullable<ReturnType<typeof useWorkTypes>['data']>[number];
export type ShiftType = NonNullable<ReturnType<typeof useShiftTypes>['data']>[number];
export type Template = NonNullable<ReturnType<typeof useTemplates>['data']>[number];
export type Period = NonNullable<ReturnType<typeof usePeriods>['data']>[number];
export type Submission = NonNullable<ReturnType<typeof useSubmissions>['data']>[number];

type DayName = ShiftType['dayTimes'][number]['dayOfWeek'];
const startOn = (s: Pick<ShiftType, 'dayTimes'>, day?: DayName) =>
  (day ? s.dayTimes.find((d) => d.dayOfWeek === day)?.startTime : s.dayTimes.map((d) => d.startTime).sort()[0]) ?? '99:99';

/**
 * Shift types earliest first, everywhere they're shown: by that day's start when a day is given,
 * otherwise by the earliest start in the week; then by name.
 */
export function sortShiftTypes<T extends Pick<ShiftType, 'dayTimes' | 'name'>>(list: readonly T[], day?: DayName): T[] {
  return [...list].sort((a, b) => startOn(a, day).localeCompare(startOn(b, day)) || a.name.localeCompare(b.name));
}
