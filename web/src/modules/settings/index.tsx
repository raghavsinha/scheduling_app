import type { AppModule } from '@/app/types';
import { AdminOnly } from '@/app/store';
import { SettingsPage } from './SettingsPage';

/** Screen 13. */
export const settingsModule: AppModule = {
  id: 'settings',
  storeRoutes: [{ path: 'settings', element: <AdminOnly><SettingsPage /></AdminOnly> }],
  nav: [{ to: 'settings', label: 'Settings', audience: 'admin', order: 48 }],
};
