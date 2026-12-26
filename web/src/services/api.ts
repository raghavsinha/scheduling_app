import { createApiClient, type ApiClient } from '@client';
import type { AuthService } from './auth';

export type { ApiClient, components } from '@client';

/** The API client, identified by whichever auth service is active. `fetch` is for tests. */
export const createApi = (baseUrl: string, auth: AuthService, fetch?: (request: Request) => Promise<Response>): ApiClient =>
  createApiClient({ baseUrl, getIdToken: async () => undefined, getHeaders: () => auth.authHeaders(), ...(fetch ? { fetch } : {}) });
