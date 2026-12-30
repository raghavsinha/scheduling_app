import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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

/** Requests you sent or that were sent to you (for the "asked you to cover" banner). Same cache as the Covers screen. */
export function useMyCoverRequests() {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: ['cover-requests', storeId, 'list', 'MY_REQUESTS'],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/cover-requests', { params: { path: { storeId }, query: { mode: 'MY_REQUESTS' } } })),
  });
}

export type CoverDraft = { shiftAssignmentId: string; requestType: 'COVER' | 'SWAP'; coveringUserId?: string; swapAssignmentId?: string };

/** Preflight for a cover or swap: allowed or not, why, warnings, and whether it has to be a swap. Creates nothing. */
export function useCoverPreflight(draft: CoverDraft | null) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: ['cover-preflight', storeId, draft],
    queryFn: () => unwrap(api.POST('/stores/{storeId}/cover-requests/validate', { params: { path: { storeId } }, body: draft! })),
    enabled: !!draft, retry: false, staleTime: 0, gcTime: 0,
  });
}

/** For your own shift: who could take it outright, and who's suggested, best first. Advisory only. */
export function useCoverCandidates(shiftAssignmentId: string) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: ['cover-candidates', storeId, shiftAssignmentId],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/cover-requests/candidates', { params: { path: { storeId }, query: { shiftAssignmentId } } })),
  });
}
export type CoverCandidate = NonNullable<ReturnType<typeof useCoverCandidates>['data']>[number];

export function useCoverRequest(coverRequestId: string | undefined) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: ['cover-requests', storeId, coverRequestId],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/cover-requests/{coverRequestId}', { params: { path: { storeId, coverRequestId: coverRequestId! } } })),
    enabled: !!coverRequestId,
  });
}

export function useSendCoverRequest() {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CoverDraft) => unwrap(api.POST('/stores/{storeId}/cover-requests', { params: { path: { storeId } }, body })),
    onSuccess: () => Promise.all([queryClient.invalidateQueries({ queryKey: keys(storeId) }), queryClient.invalidateQueries({ queryKey: ['cover-requests', storeId] })]),
  });
}
