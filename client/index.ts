/**
 * Typed API client for the frontend. Paths, parameters, bodies and responses are all checked
 * at compile time against client/schema.d.ts, which is generated from the server's route schemas.
 *
 *   const api = createApiClient({ baseUrl, getIdToken: async () => session.idToken });
 *   const { data, error } = await api.GET('/stores/{storeId}', { params: { path: { storeId } } });
 */
import createClient from 'openapi-fetch';
import type { paths } from './schema';

export type { paths, components } from './schema';

export interface ApiClientOptions {
  baseUrl: string;
  /** The Cognito ID token (the API refuses access tokens). Undefined when signed out. */
  getIdToken: () => Promise<string | undefined>;
  /** Extra headers for every request (the local dev server's identity header, for example). */
  getHeaders?: () => Promise<Record<string, string>>;
  fetch?: (request: Request) => Promise<Response>;
}

export function createApiClient({ baseUrl, getIdToken, getHeaders, fetch }: ApiClientOptions) {
  const client = createClient<paths>({ baseUrl, ...(fetch ? { fetch } : {}) });
  client.use({
    async onRequest({ request }) {
      const token = await getIdToken();
      if (token) request.headers.set('Authorization', `Bearer ${token}`);
      for (const [name, value] of Object.entries((await getHeaders?.()) ?? {})) request.headers.set(name, value);
      return request;
    },
  });
  return client;
}

export type ApiClient = ReturnType<typeof createApiClient>;
