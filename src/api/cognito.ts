import { FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import { DatabaseClient } from '../database/database-client.type';
import { ConflictError } from '../common/errors/conflict.error';
import { normalizeEmail } from '../handlers/users/user.utils';
import { ResolveActor } from './auth';

/** The Cognito claims this app reads. API Gateway passes every claim as a string. */
export interface CognitoClaims {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  given_name?: unknown;
  family_name?: unknown;
  phone_number?: unknown;
  /** 'id' or 'access'. */
  token_use?: unknown;
}

/**
 * Claims that API Gateway's Cognito JWT authorizer already verified, read from the Lambda event
 * that @fastify/aws-lambda attaches to the request (never from client headers).
 * Undefined when the app is not running behind API Gateway.
 */
export function apiGatewayClaims(request: FastifyRequest): CognitoClaims | undefined {
  const event = (request as FastifyRequest & { awsLambda?: { event?: any } }).awsLambda?.event;
  return event?.requestContext?.authorizer?.jwt?.claims;
}

const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

const isP2002 = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** The profile Cognito vouches for: a verified email and a name, when the token carries them. */
function profileFrom(claims: CognitoClaims) {
  const rawEmail = str(claims.email);
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  return {
    email: rawEmail && verified ? normalizeEmail(rawEmail) : undefined,
    name: str(claims.name) ?? str([claims.given_name, claims.family_name].map(str).filter(Boolean).join(' ')),
    // Contact detail only, never used for identity, so an unverified number is fine (verifying needs paid SMS).
    phoneNumber: str(claims.phone_number),
  };
}

/**
 * Production identity: maps a Cognito user to a users row via the `sub` claim.
 * Only ID tokens are accepted: access tokens carry no email or name, so they could neither
 * sign someone up nor keep their profile in sync.
 *
 * First sign-in (no row has this sub yet) needs a verified email:
 *  - a row with that email and no sub (an admin invite, or seed data) is linked to this sub;
 *  - otherwise a new user is created. Anyone may sign in and create a store; store data stays
 *    behind membership, which only a store admin can grant.
 * An unverified email never links: otherwise anyone could sign up with a staff member's address
 * and take over the invited row.
 *
 * Cognito owns email and phone number: every request copies the token's verified email and phone number onto the row
 * when they differ. The name comes from Cognito only when the row is first linked or created; after that the app owns
 * it (the person changes it in Settings, PATCH /me), so a stale name in a token never undoes their change.
 */
export function cognitoActor(db: DatabaseClient, readClaims = apiGatewayClaims): ResolveActor {
  const bySub = (sub: string) =>
    db.user.findUnique({ where: { cognitoSub: sub }, select: { id: true, email: true, phoneNumber: true } });

  return async (request) => {
    const claims = readClaims(request);
    const sub = str(claims?.sub);
    if (!claims || !sub || claims.token_use !== 'id') return null;
    const { email, name, phoneNumber } = profileFrom(claims);

    let user = await bySub(sub);
    if (!user) {
      if (!email) return null;
      try {
        // Their own name replaces the one the admin typed when inviting them.
        const linked = await db.user.updateMany({ where: { email, cognitoSub: null }, data: { cognitoSub: sub, ...(name ? { name } : {}) } });
        if (linked.count === 0) await db.user.create({ data: { cognitoSub: sub, email, name: name ?? email.split('@')[0] } });
      } catch (error) {
        // Either a parallel first request from the same person won (fine, re-read below),
        // or the email already belongs to a different Cognito account.
        if (!isP2002(error)) throw error;
      }
      user = await bySub(sub);
      if (!user) throw new ConflictError('This email is already linked to a different account.');
    }

    const changes = {
      ...(email && email !== user.email ? { email } : {}),
      ...(phoneNumber && phoneNumber !== user.phoneNumber ? { phoneNumber } : {}),
    };
    if (changes.email || changes.phoneNumber) {
      try {
        await db.user.update({ where: { id: user.id }, data: changes });
      } catch (error) {
        if (!isP2002(error) || !changes.email) throw error;
        // shortcut: the new email belongs to another row (e.g. an unclaimed invite), so the old email is kept;
        // upgrade to merging the two rows if this happens in practice.
        request.log?.warn({ userId: user.id }, 'Cognito email is used by another user; email not synced.');
        const { email: _skipped, ...rest } = changes;
        if (rest.phoneNumber) await db.user.update({ where: { id: user.id }, data: rest });
      }
    }
    return { userId: user.id };
  };
}
