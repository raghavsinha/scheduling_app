import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { storeKeys, type Submission } from '@/app/data';
import { unwrap } from '@/lib/api';

export type SubmissionBody = Pick<Submission, 'preferredMinShifts' | 'preferredMaxShifts' | 'days' | 'preferredShifts' | 'unavailableDates'>;

/** Send (replacing any earlier answer) or withdraw a person's availability for a period. */
export function useSubmissionActions(availabilityPeriodId: string, userId: string) {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: storeKeys.availability(storeId) });
  const params = { path: { storeId, availabilityPeriodId, userId } };
  return {
    save: useMutation({ onSuccess, mutationFn: (body: SubmissionBody) => unwrap(api.PUT('/stores/{storeId}/availability-periods/{availabilityPeriodId}/submissions/{userId}', { params, body })) }),
    withdraw: useMutation({ onSuccess, mutationFn: () => unwrap(api.DELETE('/stores/{storeId}/availability-periods/{availabilityPeriodId}/submissions/{userId}', { params })) }),
  };
}
