import type { AppModule } from '@/app/types';
import { AdminOnly } from '@/app/store';
import { TeamPage } from './TeamPage';

/** Screen 7. */
export const teamModule: AppModule = {
  id: 'team',
  storeRoutes: [{ path: 'team', element: <AdminOnly><TeamPage /></AdminOnly> }],
  nav: [{ to: 'team', label: 'Team', audience: 'admin', order: 30 }],
};
