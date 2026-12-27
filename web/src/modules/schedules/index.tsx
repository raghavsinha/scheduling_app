import type { AppModule } from '@/app/types';
import { AdminOnly } from '@/app/store';
import { SchedulesPage } from './SchedulesPage';
import { SchedulePage } from './SchedulePage';

/** Screens 10 to 12. Admins' home. */
export const schedulesModule: AppModule = {
  id: 'schedules',
  storeRoutes: [
    { path: 'schedules', element: <AdminOnly><SchedulesPage /></AdminOnly> },
    { path: 'schedules/:scheduleId', element: <AdminOnly><SchedulePage /></AdminOnly> },
  ],
  nav: [{ to: 'schedules', label: 'Schedules', audience: 'admin', order: 10 }],
};
