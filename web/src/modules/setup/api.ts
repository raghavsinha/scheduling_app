import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/services/context';
import { useStore } from '@/app/store';
import { storeKeys, type ShiftType } from '@/app/data';
import { unwrap } from '@/lib/api';

export type DayOfWeek = ShiftType['dayTimes'][number]['dayOfWeek'];
export const DAYS: Array<{ day: DayOfWeek; short: string; long: string }> = [
  { day: 'MONDAY', short: 'Mon', long: 'Monday' }, { day: 'TUESDAY', short: 'Tue', long: 'Tuesday' },
  { day: 'WEDNESDAY', short: 'Wed', long: 'Wednesday' }, { day: 'THURSDAY', short: 'Thu', long: 'Thursday' },
  { day: 'FRIDAY', short: 'Fri', long: 'Friday' }, { day: 'SATURDAY', short: 'Sat', long: 'Saturday' }, { day: 'SUNDAY', short: 'Sun', long: 'Sunday' },
];

export function useTemplates(includeArchived = false) {
  const api = useApi();
  const { storeId } = useStore();
  return useQuery({
    queryKey: [...storeKeys.templates(storeId), { includeArchived }],
    queryFn: () => unwrap(api.GET('/stores/{storeId}/weekly-templates', { params: { path: { storeId }, query: includeArchived ? { includeArchived: 'true' } : {} } })),
  });
}
export type Template = NonNullable<ReturnType<typeof useTemplates>['data']>[number];
export type Requirement = Omit<Template['requirements'][number], 'id'>;

/** Every Setup change. A work or shift type change also refreshes members (qualifications show names) and templates. */
export function useSetupActions() {
  const api = useApi();
  const { storeId } = useStore();
  const queryClient = useQueryClient();
  const refresh = (...keys: Array<readonly unknown[]>) => () => Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  const workTypesChanged = refresh(storeKeys.workTypes(storeId), storeKeys.members(storeId));
  const shiftTypesChanged = refresh(storeKeys.shiftTypes(storeId), storeKeys.templates(storeId));
  const templatesChanged = refresh(storeKeys.templates(storeId));
  const store = { path: { storeId } };

  return {
    createWorkType: useMutation({ onSuccess: workTypesChanged,
      mutationFn: (body: { name: string; description?: string | null; displayOrder?: number }) => unwrap(api.POST('/stores/{storeId}/work-types', { params: store, body })) }),
    updateWorkType: useMutation({ onSuccess: workTypesChanged,
      mutationFn: ({ id, ...body }: { id: string; name?: string; description?: string | null; displayOrder?: number; archived?: boolean }) =>
        unwrap(api.PATCH('/stores/{storeId}/work-types/{workTypeId}', { params: { path: { storeId, workTypeId: id } }, body })) }),
    /** Several display-order changes at once (moving a row up or down renumbers the list). */
    reorderWorkTypes: useMutation({ onSuccess: workTypesChanged,
      mutationFn: (changes: Array<{ id: string; displayOrder: number }>) => Promise.all(changes.map(({ id, displayOrder }) =>
        unwrap(api.PATCH('/stores/{storeId}/work-types/{workTypeId}', { params: { path: { storeId, workTypeId: id } }, body: { displayOrder } })))) }),

    createShiftType: useMutation({ onSuccess: shiftTypesChanged,
      mutationFn: (body: { name: string; description?: string | null; dayTimes: ShiftType['dayTimes'] }) => unwrap(api.POST('/stores/{storeId}/shift-types', { params: store, body })) }),
    updateShiftType: useMutation({ onSuccess: shiftTypesChanged,
      mutationFn: ({ id, ...body }: { id: string; name?: string; description?: string | null; dayTimes?: ShiftType['dayTimes']; archived?: boolean }) =>
        unwrap(api.PATCH('/stores/{storeId}/shift-types/{shiftTypeId}', { params: { path: { storeId, shiftTypeId: id } }, body })) }),

    createTemplate: useMutation({ onSuccess: templatesChanged,
      mutationFn: (body: { name: string; isDefault?: boolean; requirements?: Requirement[] }) => unwrap(api.POST('/stores/{storeId}/weekly-templates', { params: store, body })) }),
    updateTemplate: useMutation({ onSuccess: templatesChanged,
      mutationFn: ({ id, ...body }: { id: string; name?: string; isDefault?: boolean; requirements?: Requirement[] }) =>
        unwrap(api.PATCH('/stores/{storeId}/weekly-templates/{weeklyTemplateId}', { params: { path: { storeId, weeklyTemplateId: id } }, body })) }),
    archiveTemplate: useMutation({ onSuccess: templatesChanged,
      mutationFn: (id: string) => unwrap(api.DELETE('/stores/{storeId}/weekly-templates/{weeklyTemplateId}', { params: { path: { storeId, weeklyTemplateId: id } } })) }),
  };
}
