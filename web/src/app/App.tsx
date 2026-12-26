import { useCallback, useEffect, useState } from 'react';
import { SessionContext } from './session';
import { createBrowserRouter, RouterProvider, type RouteObject } from 'react-router';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import type { AppModule } from './types';
import { StoreBoundary } from './store';
import { Shell, StoreHome } from './Shell';
import { ServicesProvider, useServices, type Services } from '@/services/context';
import { Empty } from '@/ui';

/** All routes, built from the modules: global routes at the top, store routes inside the shell. */
export function buildRoutes(modules: AppModule[]): RouteObject[] {
  return [
    ...modules.flatMap((m) => m.routes ?? []),
    {
      path: '/stores/:storeId',
      element: <StoreBoundary><Shell modules={modules} /></StoreBoundary>,
      children: [{ index: true, element: <StoreHome modules={modules} /> }, ...modules.flatMap((m) => m.storeRoutes ?? [])],
    },
    { path: '*', element: <Empty>Page not found. <a href="/">Go home</a></Empty> },
  ];
}

/** Shows the auth method's sign-in screen until there's a session, then the app. */
function AuthGate({ modules }: { modules: AppModule[] }) {
  const { auth } = useServices();
  const queryClient = useQueryClient();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => { auth.isSignedIn().then(setSignedIn); }, [auth]);
  const signOut = useCallback(async () => {
    await auth.signOut();
    queryClient.clear(); // nothing from this person may show for the next one
    window.history.replaceState(null, '', '/');
    setSignedIn(false);
  }, [auth, queryClient]);
  if (signedIn === null) return null;
  if (!signedIn) return <auth.SignInScreen onSignedIn={() => setSignedIn(true)} />;
  return <SessionContext.Provider value={{ signOut }}><Routes modules={modules} /></SessionContext.Provider>;
}

/** A fresh router per sign-in, starting from the current address. */
function Routes({ modules }: { modules: AppModule[] }) {
  const [router] = useState(() => createBrowserRouter(buildRoutes(modules)));
  return <RouterProvider router={router} />;
}

export function App({ services, modules, queryClient }: { services: Services; modules: AppModule[]; queryClient?: QueryClient }) {
  const [client] = useState(() => queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000 } } }));
  return (
    <ServicesProvider services={services}>
      <QueryClientProvider client={client}>
        <AuthGate modules={modules} />
      </QueryClientProvider>
    </ServicesProvider>
  );
}
