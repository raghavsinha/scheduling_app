import type { AppModule } from '@/app/types';
import { MyShiftsPage } from './MyShiftsPage';
import { ShiftPage } from './ShiftPage';

/** Screens 3 and 4: your upcoming shifts, the whole store's week (also in the old spreadsheet layout, in a popup), and one shift with asking for a cover. Employees' home. */
export const shiftsModule: AppModule = {
  id: 'shifts',
  storeRoutes: [{ path: 'shifts', element: <MyShiftsPage /> }, { path: 'shifts/:assignmentId', element: <ShiftPage /> }],
  nav: [{ to: 'shifts', label: 'My shifts', audience: 'everyone', order: 50, icon: 'shifts' }],
};
