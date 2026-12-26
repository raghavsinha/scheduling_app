import { FastifyRequest } from 'fastify';
import { StoreUser, UserType } from '@prisma/client';
import { DatabaseClient } from '../database/database-client.type';
import { ForbiddenError } from './errors';

/** The authenticated caller. Always a row in the users table. */
export interface Actor {
  userId: string;
}

/**
 * Turns a request into the caller, or null when the request carries no valid identity.
 * This is the single seam for authentication: local development uses a header,
 * production will read the claims API Gateway's Cognito JWT authorizer has already verified.
 */
export type ResolveActor = (request: FastifyRequest) => Promise<Actor | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DEV_USER_HEADER = 'x-dev-user-id';

/**
 * DEVELOPMENT ONLY: trusts a header naming the user, by ID or by email (the local web app signs
 * in by email). Anyone can claim to be anyone, so this must never be wired into a deployed environment.
 */
export function devHeaderActor(db: DatabaseClient): ResolveActor {
  return async (request) => {
    const value = request.headers[DEV_USER_HEADER];
    if (typeof value !== 'string') return null;
    const where = UUID.test(value) ? { id: value } : value.includes('@') ? { email: value.trim().toLowerCase() } : null;
    if (!where) return null;
    const user = await db.user.findUnique({ where, select: { id: true } });
    return user ? { userId: user.id } : null;
  };
}

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor;
    /** The caller's active membership; set on every /stores/:storeId/* route. */
    membership: StoreUser;
    /** The error response sent, if any; read by the request log line. */
    failure: { error: string; message: string; details?: unknown } | null;
  }
  interface FastifyContextConfig {
    /** Route needs no authenticated caller. */
    public?: boolean;
  }
}

export const isAdmin = (request: FastifyRequest) => request.membership.userType === UserType.ADMIN;

/** Route-level guard: the caller must be an admin of the store in the URL. */
export async function adminOnly(request: FastifyRequest): Promise<void> {
  if (!isAdmin(request)) throw new ForbiddenError('Store admin access is required.');
}

/** The caller may act on `userId`'s own data, or on anyone's if they are an admin. */
export function assertSelfOrAdmin(request: FastifyRequest, userId: string): void {
  if (request.actor.userId !== userId && !isAdmin(request)) {
    throw new ForbiddenError('You may only act on your own records.');
  }
}
