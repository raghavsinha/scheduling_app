import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { unwrap } from '@/lib/api';

const key = (storeId: string) => ['messages', storeId] as const;

/** What admins have sent, newest first, with read counts. */
export function useMessages() {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({ queryKey: key(storeId), queryFn: () => unwrap(api.GET('/stores/{storeId}/messages', { params: { path: { storeId } } })) });
}
export type Message = NonNullable<ReturnType<typeof useMessages>['data']>[number];
export type Audience = Message['audience'];
export type NewMessage = { subject: string; body: string; audience: Audience; userIds?: string[]; workTypeIds?: string[]; copyToSender?: boolean };

export function useSendMessage() {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: NewMessage) => unwrap(api.POST('/stores/{storeId}/messages', { params: { path: { storeId } }, body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key(storeId) }),
  });
}
