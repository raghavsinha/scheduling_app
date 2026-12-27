import type { AppModule } from './types';
import { storesModule } from '@/modules/stores';
import { notificationsModule } from '@/modules/notifications';
import { teamModule } from '@/modules/team';
import { setupModule } from '@/modules/setup';

/**
 * Every feature in the app. Routes, navigation and top-bar widgets all come from this list:
 * add a module here to turn it on, remove its line to turn it off.
 */
export const modules: AppModule[] = [
  storesModule,
  teamModule,
  setupModule,
  notificationsModule,
];
