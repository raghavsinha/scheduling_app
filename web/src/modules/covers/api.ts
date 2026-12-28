import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { unwrap } from '@/lib/api';

export type Mode = 'MY_REQUESTS' | 'AVAILABLE' | 'ADMIN';
const keys = (storeId: string) => ['cover-requests', storeId] as const;

/** Mine (sent or addressed to me), open ones others offer, or (admins) every request. Newest first. */
export function useCoverList(mode: Mode, enabled = true) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...keys(storeId), 'list', mode],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/cover-requests', { params: { path: { storeId }, query: { mode } } })),
    enabled,
  });
}
export type CoverRequest = NonNullable<ReturnType<typeof useCoverList>['data']>[number];

/** Published schedules as employees see them; the same cache as My shifts. Used to describe each request's shifts. */
export function useReleasedSchedules() {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: ['schedules', storeId, 'released', 'all'],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/schedules', { params: { path: { storeId }, query: { status: 'PUBLISHED', released: 'true' } } })),
  });
}
export type Released = NonNullable<ReturnType<typeof useReleasedSchedules>['data']>;

export type Redirect = { coveringUserId: string; requestType: 'COVER' | 'SWAP'; swapAssignmentId?: string };

/**
 * Every action on a request. Whatever happens (success or a conflict because it changed meanwhile),
 * the requests and the schedules are fetched again, so nothing is shown optimistically.
 */
export function useCoverActions() {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const onSettled = () => Promise.all([queryClient.invalidateQueries({ queryKey: keys(storeId) }), queryClient.invalidateQueries({ queryKey: ['schedules', storeId] })]);
  const params = (coverRequestId: string) => ({ params: { path: { storeId, coverRequestId } } });
  const act = (action: 'accept' | 'decline' | 'open' | 'cancel' | 'approve' | 'reject') =>
    (id: string) => unwrap(api.POST(`/stores/{storeId}/cover-requests/{coverRequestId}/${action}`, params(id)));
  return {
    accept: useMutation({ onSettled, mutationFn: act('accept') }),
    decline: useMutation({ onSettled, mutationFn: act('decline') }),
    open: useMutation({ onSettled, mutationFn: act('open') }),
    cancel: useMutation({ onSettled, mutationFn: act('cancel') }),
    approve: useMutation({ onSettled, mutationFn: act('approve') }),
    reject: useMutation({ onSettled, mutationFn: act('reject') }),
    redirect: useMutation({ onSettled, mutationFn: ({ id, body }: { id: string; body: Redirect }) =>
      unwrap(api.POST('/stores/{storeId}/cover-requests/{coverRequestId}/redirect', { ...params(id), body })) }),
  };
}

/** Preflight for sending a request to someone else (redirect), as on the shift page. */
export function useRedirectCheck(shiftAssignmentId: string | null, body: Redirect | null) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: ['cover-preflight', storeId, shiftAssignmentId, body],
    queryFn: () => unwrap(api.POST('/stores/{storeId}/cover-requests/validate', { params: { path: { storeId } }, body: { shiftAssignmentId: shiftAssignmentId!, ...body! } })),
    enabled: !!shiftAssignmentId && !!body, retry: false, staleTime: 0, gcTime: 0,
  });
}
