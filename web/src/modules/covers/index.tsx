import type { AppModule } from '@/app/types';
import { CoversPage } from './CoversPage';

/** Screen 5: covers and swaps — answering, claiming, managing your own, and (admins) approving. */
export const coversModule: AppModule = {
  id: 'covers',
  storeRoutes: [{ path: 'covers', element: <CoversPage /> }],
  nav: [{ to: 'covers', label: 'Covers', audience: 'everyone', order: 55, icon: 'covers' }],
};
