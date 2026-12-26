/**
 * Shared pieces of the fake backend. Handlers are declared with route(), which types each one
 * against the generated API contract (client/schema.d.ts): a fake that returns the wrong shape, or
 * a route that changes on the server, fails the web typecheck instead of silently drifting.
 */
import type { paths } from '@client';
import type { Membership, State, User } from './seed';

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
type Op<P extends keyof paths, M extends Method> = NonNullable<paths[P][M]>;
/** The success body the contract declares for an operation (200, else 201; none for 204). */
export type Success<O> = O extends { responses: infer R }
  ? R extends { 200: { content: { 'application/json': infer B } } } ? B
  : R extends { 201: { content: { 'application/json': infer B } } } ? B
  : undefined
  : never;
type RequestBody<O> = O extends { requestBody?: { content: { 'application/json': infer B } } } ? B : undefined;
export type ResponseOf<P extends keyof paths, M extends Method> = Success<Op<P, M>>;

export interface Context<B = unknown> {
  state: State;
  actor: User;
  params: Record<string, string>;
  query: URLSearchParams;
  body: B;
  /** Set on /stores/{storeId}/* routes: the caller's active membership. */
  membership?: Membership;
  now: () => string;
  newId: () => string;
}

export interface Reply<T> { __reply: true; status: number; body: T }
export const reply = <T>(status: number, body: T): Reply<T> => ({ __reply: true, status, body });

export interface Handler {
  method: Uppercase<Method>;
  path: string;
  adminOnly: boolean;
  handle: (ctx: Context<any>) => unknown;
}

/** Declares a fake route. `path` and the handler's return type come from the real API contract. */
export function route<P extends keyof paths, M extends Method>(
  method: M & keyof paths[P], path: P,
  handle: (ctx: Context<RequestBody<Op<P, M>>>) => ResponseOf<P, M> | Reply<ResponseOf<P, M>>,
  options: { adminOnly?: boolean } = {},
): Handler {
  return { method: method.toUpperCase() as Uppercase<Method>, path: path as string, adminOnly: options.adminOnly ?? false, handle };
}
