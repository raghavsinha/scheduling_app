import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { storeKeys, type Period } from '@/app/data';
import { unwrap } from '@/lib/api';

type Mode = Period['entryMode'];

/** Create, edit, open, close, delete and remind; each refreshes every availability query in the store. */
export function usePeriodActions() {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: storeKeys.availability(storeId) });
  const path = (availabilityPeriodId: string) => ({ params: { path: { storeId, availabilityPeriodId } } });
  return {
    create: useMutation({ onSuccess,
      mutationFn: (body: { startDate: string; endDate: string; entryMode: Mode }) =>
        unwrap(api.POST('/stores/{storeId}/availability-periods', { params: { path: { storeId } }, body })) }),
    update: useMutation({ onSuccess,
      mutationFn: ({ id, ...body }: { id: string; startDate?: string; endDate?: string; entryMode?: Mode }) =>
        unwrap(api.PATCH('/stores/{storeId}/availability-periods/{availabilityPeriodId}', { ...path(id), body })) }),
    open: useMutation({ onSuccess, mutationFn: (id: string) => unwrap(api.POST('/stores/{storeId}/availability-periods/{availabilityPeriodId}/open', path(id))) }),
    close: useMutation({ onSuccess, mutationFn: (id: string) => unwrap(api.POST('/stores/{storeId}/availability-periods/{availabilityPeriodId}/close', path(id))) }),
    remove: useMutation({ onSuccess, mutationFn: (id: string) => unwrap(api.DELETE('/stores/{storeId}/availability-periods/{availabilityPeriodId}', path(id))) }),
    remind: useMutation({
      mutationFn: (id: string) => unwrap(api.POST('/stores/{storeId}/availability-periods/{availabilityPeriodId}/reminders', { ...path(id), body: {} })) }),
  };
}
