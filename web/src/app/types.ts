import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router';
import type { TabIconName } from './TabIcon';

/** Who sees a nav item. Admins are employees too, so they see 'everyone' items; 'employee' items are for non-admins only. */
export type Audience = 'everyone' | 'admin' | 'employee';

export interface NavItem {
  /** Path relative to the store, e.g. 'shifts' → /stores/:storeId/shifts. */
  to: string;
  label: string;
  audience: Audience;
  /** Lower comes first. The first item a person can see is their home page in the store. */
  order: number;
  /** Its phone tab bar icon (app/TabIcon.tsx), which animates when tapped. */
  icon?: TabIconName;
}

/**
 * A feature of the app. The shell builds the routes, navigation and top bar from the list of
 * modules in app/modules.ts; adding or removing a feature is one line there.
 */
export interface AppModule {
  id: string;
  /** Routes outside any store, after sign-in (e.g. the store picker). */
  routes?: RouteObject[];
  /** Routes inside /stores/:storeId. Wrap admin-only pages in <AdminOnly>. */
  storeRoutes?: RouteObject[];
  nav?: NavItem[];
  /** Small widgets for the store's top bar (e.g. the notifications bell). */
  topBar?: ComponentType[];
}
