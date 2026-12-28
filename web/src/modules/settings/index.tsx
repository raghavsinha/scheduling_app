import type { AppModule } from '@/app/types';
import { SettingsPage } from './SettingsPage';

/** Screen 13: everyone's own name; for admins, the store's settings too. Admins find it under Manage, others under Me. */
export const settingsModule: AppModule = {
  id: 'settings',
  storeRoutes: [{ path: 'settings', element: <SettingsPage /> }],
  nav: [
    { to: 'settings', label: 'Settings', audience: 'admin', order: 48 },
    { to: 'settings', label: 'Settings', audience: 'employee', order: 95, icon: 'settings' },
  ],
};
