import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { unwrap } from '@/lib/api';
import { scheduleKeys } from '@/modules/schedules/api';

export type StoreChanges = { name?: string; timeZone?: string; coverApprovalRequired?: boolean };

/** Store settings, bulk archiving and deleting the store. The store itself comes from /me, so that's refetched. */
export function useSettingsActions() {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const path = { params: { path: { storeId } } };
  return {
    update: useMutation({
      mutationFn: (body: StoreChanges) => unwrap(api.PATCH('/stores/{storeId}', { ...path, body })),
      onSuccess: () => queryClient.invalidateQueries({ queryKey: ['me'] }),
    }),
    archiveBefore: useMutation({
      mutationFn: (before: string) => unwrap(api.POST('/stores/{storeId}/schedules/archive', { ...path, body: { before } })),
      onSuccess: () => queryClient.invalidateQueries({ queryKey: scheduleKeys.all(storeId) }),
    }),
    remove: useMutation({ mutationFn: () => unwrap(api.DELETE('/stores/{storeId}', path)) }),
  };
}

/** The caller's own name (PATCH /me). Names show on every screen, so everything is refetched. */
export function useProfileActions() {
  const api = useApi();
  const queryClient = useQueryClient();
  return {
    rename: useMutation({
      mutationFn: (name: string) => unwrap(api.PATCH('/me', { body: { name } })),
      onSuccess: (me) => { queryClient.setQueryData(['me'], me); return queryClient.invalidateQueries(); },
    }),
  };
}
