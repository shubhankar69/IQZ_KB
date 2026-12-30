import type { JwtPayload } from 'jsonwebtoken';

/**
 * The auth module's domain types.
 */

/**
 * Why an authentication was refused.
 *
 * A closed vocabulary, because the reason goes into a log and a log
 * that says only "the token was refused" cannot be told apart from a
 * stale session and an attack.
 *
 * The reasons that come from the token library are mapped to these by
 * the verifier, and the message the library produced never reaches a
 * log: it names the issuer and the audience that were expected, and
 * those are configuration.
 */
const AUTH_FAILURE_REASONS = [
  'missing_authorization_header',
  'malformed_authorization_header',
  'malformed_token',
  'no_key_id',
  'no_subject',
  'invalid_signature',
  'expired_token',
  'issuer_mismatch',
  'audience_mismatch',
  'invalid_algorithm',
  'key_fetch_failed',
  'deactivated_user',
  'deleted_user',
  'too_many_failed_authentications',
] as const;

export type AuthFailureReason = (typeof AUTH_FAILURE_REASONS)[number];

/**
 * The refusals that are counted against the caller.
 *
 * A refusal is not automatically an attack. A token that has expired is
 * a session that ran out, and the SPA answers it by refreshing and
 * retrying; a caller whose account was deactivated is a colleague whose
 * account was closed. Neither is somebody guessing at credentials, and
 * counting them would let a busy morning lock a whole office out of the
 * API.
 *
 * What is counted is the refusal that means the credential was not
 * acceptable at all: a token that could not be read, one that named no
 * key or no subject, one whose signature did not verify, one that was
 * issued for a different realm or a different application, one signed
 * with an algorithm that is not allowed, and one that arrived when the
 * caller had already made too many.
 *
 * A missing or malformed header is not counted either: it costs the
 * server nothing to refuse, because there is no signature to check.
 */
const COUNTED_FAILURE_REASONS: ReadonlySet<string> = new Set([
  'malformed_token',
  'no_key_id',
  'no_subject',
  'invalid_signature',
  'issuer_mismatch',
  'audience_mismatch',
  'invalid_algorithm',
  'too_many_failed_authentications',
]);

/**
 * Whether this refusal is counted against the caller.
 */
export function isCountedFailure(reason: string): boolean {
  return COUNTED_FAILURE_REASONS.has(reason);
}

/**
 * The message that goes with each reason.
 *
 * The messages are written here rather than taken from the library so
 * that nothing the library says, which names the issuer and the
 * audience and the algorithm, can reach a log by accident.
 */
export const AUTH_FAILURE_MESSAGES: Record<AuthFailureReason, string> = {
  missing_authorization_header: 'The request carried no authorization header.',
  malformed_authorization_header: 'The authorization header was not a bearer token.',
  malformed_token: 'The token could not be read.',
  no_key_id: 'The token named no key.',
  no_subject: 'The token named no subject.',
  invalid_signature: 'The token signature was not valid.',
  expired_token: 'The token had expired.',
  issuer_mismatch: 'The token was not issued by this realm.',
  audience_mismatch: 'The token was not issued for this application.',
  invalid_algorithm: 'The token was signed with an algorithm that is not allowed.',
  key_fetch_failed: 'The signing key could not be fetched.',
  deactivated_user: 'The user is deactivated.',
  deleted_user: 'The user has been deleted.',
  too_many_failed_authentications:
    'The caller made too many requests with a credential the server would not accept.',
};

/**
 * A token that has been verified.
 *
 * The verifier produces it, and the auth service turns it into a
 * principal. It is in its own file because the two are separate classes
 * and neither should have to import the other to name this.
 */
export interface VerifiedToken {
  subject: string;
  email: string | null;
  name: string;
  /** The roles the token carries, from the realm and from the client. */
  roles: string[];
  /** The groups the user belongs to: `client-acme` and the like. */
  groups: string[];
  claims: JwtPayload;
}
