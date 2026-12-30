import type { Role } from '@iqz-kb/shared';
import { ROLES } from '@iqz-kb/shared';

export interface TokenUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}

/**
 * Decode a JWT payload without verifying it.
 *
 * This is only ever used for *display* purposes: the name shown in the
 * header, the role used to decide which buttons to render. Every decision
 * that matters is enforced again by the API, which verifies the signature.
 */
export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const [, payload] = token.split('.');
    if (!payload) return null;
    return JSON.parse(
      atob(payload.replace(/-/g, '+').replace(/_/g, '/')),
    ) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Read the user from the access token.
 *
 * The role comes from the Keycloak client-roles claim. The central `ROLES`
 * tuple is the single source of truth: anything not in it is silently
 * dropped, so a realm-side typo cannot manufacture a role the SPA does not
 * know about.
 */
export function extractUserFromToken(token: string): TokenUser | null {
  const claims = decodeJwtPayload(token);
  if (!claims) return null;

  const realmRoles =
    (claims.realm_access as { roles?: string[] } | undefined)?.roles ?? [];

  const clientRoles = (
    (claims.resource_access as Record<string, { roles?: string[] }> | undefined)?.[
      'iqz-kb-web'
    ]?.roles ?? []
  );

  const allRoles = [...realmRoles, ...clientRoles];
  const role = ROLES.find((r) => allRoles.includes(r)) ?? 'viewer';

  return {
    id: (claims.sub as string | undefined) ?? '',
    email:
      (claims.email as string | undefined) ??
      (claims.preferred_username as string | undefined) ??
      '',
    displayName:
      (claims.name as string | undefined) ??
      (claims.preferred_username as string | undefined) ??
      (claims.email as string | undefined) ??
      '',
    role,
  };
}
