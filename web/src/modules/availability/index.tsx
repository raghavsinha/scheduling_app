import type { AppModule } from '@/app/types';
import { AvailabilityPage } from './AvailabilityPage';

/** Screen 6: everyone's own availability (admins also use it to fill in for someone). */
export const availabilityModule: AppModule = {
  id: 'availability',
  storeRoutes: [{ path: 'availability', element: <AvailabilityPage /> }],
  nav: [{ to: 'availability', label: 'My availability', audience: 'everyone', order: 60, icon: 'availability' }],
};
