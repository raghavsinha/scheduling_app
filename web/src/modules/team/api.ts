import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { storeKeys } from '@/app/data';
import { unwrap } from '@/lib/api';

type Role = 'ADMIN' | 'EMPLOYEE';

/** Invite, change role or colour, set qualifications and remove; each refreshes the roster (and /me, in case it's you). */
export function useTeamActions() {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const onSuccess = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: storeKeys.members(storeId) }),
    queryClient.invalidateQueries({ queryKey: ['me'] }),
  ]);
  const member = (userId: string) => ({ path: { storeId, userId } });
  return {
    invite: useMutation({
      mutationFn: (body: { email: string; name?: string; userType: Role }) =>
        unwrap(api.POST('/stores/{storeId}/members', { params: { path: { storeId } }, body })),
      onSuccess,
    }),
    restore: useMutation({
      mutationFn: (userId: string) => unwrap(api.POST('/stores/{storeId}/members/{userId}/restore', { params: member(userId) })),
      onSuccess,
    }),
    resendInvite: useMutation({
      mutationFn: (userId: string) => unwrap(api.POST('/stores/{storeId}/members/{userId}/invite', { params: member(userId) })),
      onSuccess,
    }),
    setRole: useMutation({
      mutationFn: ({ userId, userType }: { userId: string; userType: Role }) =>
        unwrap(api.PATCH('/stores/{storeId}/members/{userId}', { params: member(userId), body: { userType } })),
      onSuccess,
    }),
    setColour: useMutation({
      mutationFn: ({ userId, color }: { userId: string; color: string }) =>
        unwrap(api.PATCH('/stores/{storeId}/members/{userId}', { params: member(userId), body: { color } })),
      onSuccess,
    }),
    setWorkTypes: useMutation({
      mutationFn: ({ userId, workTypeIds }: { userId: string; workTypeIds: string[] }) =>
        unwrap(api.PUT('/stores/{storeId}/members/{userId}/work-types', { params: member(userId), body: { workTypeIds } })),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (userId: string) => unwrap(api.DELETE('/stores/{storeId}/members/{userId}', { params: member(userId) })),
      onSuccess,
    }),
  };
}
