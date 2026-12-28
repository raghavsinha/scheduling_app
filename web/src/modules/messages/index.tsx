import type { AppModule } from '@/app/types';
import { AdminOnly } from '@/app/store';
import { MessagesPage } from './MessagesPage';

/** Screen 15. */
export const messagesModule: AppModule = {
  id: 'messages',
  storeRoutes: [{ path: 'messages', element: <AdminOnly><MessagesPage /></AdminOnly> }],
  nav: [{ to: 'messages', label: 'Messages', audience: 'admin', order: 44 }],
};
