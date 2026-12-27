import type { AppModule } from '@/app/types';
import { AdminOnly } from '@/app/store';
import { PeriodsPage } from './PeriodsPage';

/** Screen 9. */
export const availabilityAdminModule: AppModule = {
  id: 'availability-admin',
  storeRoutes: [{ path: 'availability-periods', element: <AdminOnly><PeriodsPage /></AdminOnly> }],
  nav: [{ to: 'availability-periods', label: 'Availability', audience: 'admin', order: 20 }],
};
