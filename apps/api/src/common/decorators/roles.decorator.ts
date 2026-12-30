import { SetMetadata } from '@nestjs/common';
import type { Role } from '@iqz-kb/shared';

export const ROLES_KEY = 'roles';

/** Restrict a route to the listed roles. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
