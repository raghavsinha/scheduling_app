import type { AppModule } from '@/app/types';
import { StoresPage } from './StoresPage';

/** Screen 2: pick or create a store. */
export const storesModule: AppModule = {
  id: 'stores',
  routes: [
    { path: '/', element: <StoresPage skipIfOne /> },
    { path: '/stores', element: <StoresPage /> },
  ],
};
