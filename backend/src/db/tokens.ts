/**
 * Injection tokens for database connections.
 */

/**
 * The privileged identity connection.
 *
 * Resolving a principal means reading and provisioning the user row before
 * we know who the user is, and the user row belongs to the identity path
 * alone. The identity path therefore uses a separate role, granted on the
 * three identity tables and nothing else.
 *
 * The application role cannot escalate to it: `iqz_identity` is not a member
 * of `iqz_app`, so `SET ROLE` is not possible.
 */
export const IDENTITY_DB = 'IDENTITY_DB';
