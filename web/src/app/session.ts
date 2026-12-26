import { createContext, useContext } from 'react';

export const SessionContext = createContext<{ signOut: () => Promise<void> } | null>(null);

/** Signs out: ends the session, forgets every cached response and returns to the sign-in screen. */
export function useSignOut() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSignOut must be used inside the app.');
  return session.signOut;
}
