import type { AppModule } from '@/app/types';
import { AdminOnly } from '@/app/store';
import { SetupPage } from './SetupPage';

/** Screen 8. */
export const setupModule: AppModule = {
  id: 'setup',
  storeRoutes: [{ path: 'setup', element: <AdminOnly><SetupPage /></AdminOnly> }],
  nav: [{ to: 'setup', label: 'Setup', audience: 'admin', order: 40 }],
};
