import type { AppModule } from '@/app/types';
import { MyShiftsPage } from './MyShiftsPage';

/** Screen 3: everyone's own upcoming shifts and the whole store's week. Employees' home. */
export const shiftsModule: AppModule = {
  id: 'shifts',
  storeRoutes: [{ path: 'shifts', element: <MyShiftsPage /> }],
  nav: [{ to: 'shifts', label: 'My shifts', audience: 'everyone', order: 50, icon: '▦' }],
};
