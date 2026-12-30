import type { Role } from '@iqz-kb/shared';

/**
 * The authenticated principal, resolved on every request from the database
 * rather than from the session token, so a role change or a revoked client
 * grant takes effect immediately instead of at the next login.
 */
export interface AuthenticatedUser {
  id: string;
  keycloakSub: string;
  email: string;
  displayName: string;
  role: Role;
  /** Client ids this user may see. Admins implicitly see all. */
  clientIds: string[];
}
