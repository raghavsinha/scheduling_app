import type { AppModule } from './types';
import { storesModule } from '@/modules/stores';
import { notificationsModule } from '@/modules/notifications';
import { teamModule } from '@/modules/team';
import { setupModule } from '@/modules/setup';
import { schedulesModule } from '@/modules/schedules';
import { availabilityAdminModule } from '@/modules/availability-admin';
import { availabilityModule } from '@/modules/availability';
import { shiftsModule } from '@/modules/shifts';
import { coversModule } from '@/modules/covers';
import { messagesModule } from '@/modules/messages';
import { settingsModule } from '@/modules/settings';
import { directoryModule } from '@/modules/directory';

/**
 * Every feature in the app. Routes, navigation and top-bar widgets all come from this list:
 * add a module here to turn it on, remove its line to turn it off.
 */
export const modules: AppModule[] = [
  storesModule,
  schedulesModule,
  availabilityAdminModule,
  teamModule,
  setupModule,
  shiftsModule,
  coversModule,
  messagesModule,
  settingsModule,
  directoryModule,
  availabilityModule,
  notificationsModule,
];
