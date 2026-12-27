import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { unwrap } from '@/lib/api';

// Under ['schedules', storeId], so publishing a schedule (which refreshes that key) refreshes these too.
const keys = (storeId: string) => ['schedules', storeId, 'released'] as const;

/** Your own upcoming shifts, from today, as released (the API leaves out unpublished edits). */
export function useMyShifts() {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...keys(storeId), 'mine'],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/my-shifts', { params: { path: { storeId } } })),
  });
}
export type MyShift = NonNullable<ReturnType<typeof useMyShifts>['data']>[number];

/** Published schedules as employees see them: the latest revision, even for admins. */
export function usePublishedSchedules() {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...keys(storeId), 'all'],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/schedules', { params: { path: { storeId }, query: { status: 'PUBLISHED', released: 'true' } } })),
  });
}
export type PublishedSchedule = NonNullable<ReturnType<typeof usePublishedSchedules>['data']>[number];
export type Week = PublishedSchedule['weeks'][number];
