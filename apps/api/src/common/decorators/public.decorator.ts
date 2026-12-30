import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Opt a route out of the global guards.
 *
 * Authentication is fail-closed: `JwtAuthGuard` and `RolesGuard` are
 * registered globally, so a route is authenticated unless it says
 * otherwise. This is the only way to say otherwise.
 *
 * Only the session routes use it. They are authenticated by the session
 * cookie or by the authorization code, not by a bearer token, and they
 * have to be reachable before anybody has one.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
