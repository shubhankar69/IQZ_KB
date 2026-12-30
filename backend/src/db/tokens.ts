/**
 * Injection tokens for database connections.
 */

/**
 * The privileged identity connection.
 *
 * Resolving a principal means reading and provisioning the user row before
 * we know who the user is, which the Row Level Security policies on
 * `users` deliberately prevent, because those policies are written in terms
 * of "the current user". The identity path therefore uses a separate role
 * with `BYPASSRLS`, granted only on the three identity tables.
 *
 * The application role cannot escalate to it: `iqz_identity` is not a member
 * of `iqz_app`, so `SET ROLE` is not possible.
 */
export const IDENTITY_DB = 'IDENTITY_DB';
