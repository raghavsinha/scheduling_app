import { useQuery } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { unwrap } from '@/lib/api';

/** The signed-in user and their store memberships. Shared by the store picker and the store shell. */
export function useMe() {
  const api = useApi();
  return useQuery({ queryKey: ['me'], queryFn: () => unwrap(api.GET('/me')) });
}
