import type { AppModule } from '@/app/types';
import { NotificationsPage } from './NotificationsPage';
import { Bell } from './Bell';

/** Screen 14 and the top-bar bell. */
export const notificationsModule: AppModule = {
  id: 'notifications',
  storeRoutes: [{ path: 'notifications', element: <NotificationsPage /> }],
  topBar: [Bell],
};
