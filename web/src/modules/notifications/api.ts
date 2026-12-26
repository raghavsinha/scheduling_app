import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { unwrap } from '@/lib/api';

const keys = { all: (storeId: string) => ['notifications', storeId] as const };

// Refreshed on window focus and after actions, plus every 5 minutes. Not faster: each poll can wake the database.
export function useUnreadCount() {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...keys.all(storeId), 'unread-count'],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/notifications/unread-count', { params: { path: { storeId } } })),
    refetchInterval: 5 * 60_000,
  });
}

export function useNotifications(state?: 'UNREAD') {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...keys.all(storeId), 'list', state ?? 'ALL'],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/notifications', { params: { path: { storeId }, query: state ? { state } : {} } })),
  });
}

/** Mark one read, mark all read, or dismiss; each refreshes the list and the bell. */
export function useNotificationActions() {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: keys.all(storeId) });
  const path = (notificationId: string) => ({ params: { path: { storeId, notificationId } } });
  return {
    // Marked read in place (not refetched), so an opened notification stays on the Unread tab until you leave it.
    read: useMutation({
      mutationFn: (id: string) => unwrap(api.POST('/stores/{storeId}/notifications/{notificationId}/read', path(id))),
      onSuccess: (updated) => {
        queryClient.setQueriesData<Array<typeof updated>>({ queryKey: [...keys.all(storeId), 'list'] },
          (list) => list?.map((n) => (n.id === updated.id ? updated : n)));
        return queryClient.invalidateQueries({ queryKey: [...keys.all(storeId), 'unread-count'] });
      },
    }),
    readAll: useMutation({ mutationFn: () => unwrap(api.POST('/stores/{storeId}/notifications/read-all', { params: { path: { storeId } } })), onSuccess }),
    dismiss: useMutation({ mutationFn: (id: string) => unwrap(api.DELETE('/stores/{storeId}/notifications/{notificationId}', path(id))), onSuccess }),
  };
}
