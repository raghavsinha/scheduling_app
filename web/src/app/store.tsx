import { createContext, useContext, type ReactNode } from 'react';
import { Navigate, Outlet, useParams } from 'react-router';
import { useMe } from './me';
import { Banner, Loader } from '@/ui';

type Me = NonNullable<ReturnType<typeof useMe>['data']>;
type Membership = Me['memberships'][number];

export interface StoreContextValue {
  storeId: string;
  store: Membership['store'];
  role: Membership['userType'];
  isAdmin: boolean;
  isOwner: boolean;
  userId: string;
}

const StoreContext = createContext<StoreContextValue | null>(null);

/** The current store and the caller's role in it. Only valid inside /stores/:storeId. */
export function useStore(): StoreContextValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error('useStore must be used inside a store route.');
  return value;
}

/**
 * Wraps every /stores/:storeId route: finds the caller's membership (from /me) and provides it.
 * A store the caller doesn't belong to sends them back to the picker.
 */
export function StoreBoundary({ children }: { children: ReactNode }) {
  const { storeId = '' } = useParams();
  const me = useMe();
  return (
    <Loader query={me}>
      {(data) => {
        const membership = data.memberships.find((m) => m.store.id === storeId);
        if (!membership) return <Navigate to="/" replace />;
        const value: StoreContextValue = {
          storeId, store: membership.store, role: membership.userType, isAdmin: membership.userType === 'ADMIN',
          isOwner: membership.store.ownerUserId === data.user.id, userId: data.user.id,
        };
        return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
      }}
    </Loader>
  );
}

/** Renders admin-only pages for admins; everyone else sees a short notice (the API refuses them anyway). */
export function AdminOnly({ children }: { children?: ReactNode }) {
  const { isAdmin } = useStore();
  if (!isAdmin) return <Banner tone="warn">Only store admins can open this page.</Banner>;
  return <>{children ?? <Outlet />}</>;
}
