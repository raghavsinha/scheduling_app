import type { AppModule } from '@/app/types';
import { DirectoryPage } from './DirectoryPage';

/** The staff directory: coworkers for employees (admins have Team). */
export const directoryModule: AppModule = {
  id: 'directory',
  storeRoutes: [{ path: 'staff', element: <DirectoryPage /> }],
  nav: [{ to: 'staff', label: 'Staff', audience: 'employee', order: 92, icon: 'staff' }],
};
