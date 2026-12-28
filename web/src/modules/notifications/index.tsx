import type { AppModule } from '@/app/types';
import { NotificationsPage } from './NotificationsPage';
import { Bell } from './Bell';

/** Screen 14 and the top-bar bell. */
export const notificationsModule: AppModule = {
  id: 'notifications',
  storeRoutes: [{ path: 'notifications', element: <NotificationsPage /> }],
  nav: [{ to: 'notifications', label: 'Notifications', audience: 'everyone', order: 90, icon: 'notifications' }],
  topBar: [Bell],
};
