/**
 * Renders the real app (the real module list, sign-in screen and API wiring) against the in-memory
 * backend, for user-flow tests. Only the network and the browser's storage are replaced.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { App } from '@/app/App';
import { modules } from '@/app/modules';
import { createDevAuth, DEV_AUTH_KEY } from '@/services/auth/dev';
import { createApi } from '@/services/api';
import { createFakeBackend } from './backend/server';
import { SEED_STORE, seedState, type State } from './backend/seed';
import { createFakeCognito } from './cognito';

class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  get length() { return this.items.size; }
  clear() { this.items.clear(); }
  getItem(key: string) { return this.items.get(key) ?? null; }
  key(index: number) { return [...this.items.keys()][index] ?? null; }
  removeItem(key: string) { this.items.delete(key); }
  setItem(key: string, value: string) { this.items.set(key, value); }
}

export interface FlowOptions {
  /** Starting data; defaults to the seed. */
  state?: State;
  /** Start signed in as this email; otherwise the flow starts at the sign-in screen. */
  signedInAs?: string;
  /** Starting address. */
  path?: string;
  /** Sign in through the Cognito screen against a fake user pool, instead of the local dev screen. */
  cognito?: boolean;
}

export function startApp({ state = seedState(), signedInAs, path = '/', cognito: useCognito }: FlowOptions = {}) {
  window.history.replaceState(null, '', path);
  const storage = new MemoryStorage();
  if (signedInAs) storage.setItem(DEV_AUTH_KEY, signedInAs);
  const cognito = useCognito ? createFakeCognito(state, storage) : undefined;
  const auth = cognito?.auth ?? createDevAuth(storage);
  const backend = createFakeBackend(state);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<App services={{ auth, api: createApi('http://api.test', auth, backend.fetch) }} modules={modules} queryClient={queryClient} />);
  return { user: userEvent.setup(), backend, state, cognito: cognito! };
}

/** Signs in through the dev sign-in screen, the way a person would. */
export async function signIn(user: ReturnType<typeof userEvent.setup>, email: string) {
  const field = await screen.findByLabelText('Email');
  await user.clear(field);
  await user.type(field, email);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

/** Opens a store from the "Your stores" list that follows signing in. */
export async function openStore(user: ReturnType<typeof userEvent.setup>, name = SEED_STORE) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await user.click(await screen.findByRole('link', { name: new RegExp(`^${escaped}\\s*(Admin|Employee)$`) }));
}

/** Signs in, then opens the store (the seed store unless named). */
export async function signInTo(user: ReturnType<typeof userEvent.setup>, email: string, store = SEED_STORE) {
  await signIn(user, email);
  await openStore(user, store);
}

/** The store's top bar, once the store has loaded. */
export const topBar = async () => within(await screen.findByRole('banner'));

/** A store in the picker, by name and the caller's role in it. */
export const storeLink = (name: string, role: 'Admin' | 'Employee') =>
  screen.findByRole('link', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*${role}$`) });
