import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@iqz-kb/shared';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AuthenticatedUser } from '../authenticated-user';
import type { RequestWithContext } from '../logging/request-context.middleware';
import { SecurityAuditLoggerService } from '../security-audit-logger.service';
import { routeOf } from '../logging/route';

/**
 * Registered globally, after `JwtAuthGuard`. A route with no `@Roles()` is
 * open to any signed-in user; a route with one is restricted to the roles
 * it names.
 *
 * A refusal is written down. The admin console is the route that
 * matters most here: a caller with the wrong role trying it, over and
 * over, is the shape of an attack, and without a record of it there is
 * nothing to notice.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly security: SecurityAuditLoggerService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) return true;

    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<RequestWithContext & { user?: AuthenticatedUser }>();
    const user = request.user;

    if (!user) {
      await this.security.record({
        event: 'auth.denied',
        outcome: 'denied',
        reason: 'no_principal',
        requiredRoles: required,
        route: routeOf(request),
      });
      throw new ForbiddenException('No authenticated user on request');
    }

    if (!required.includes(user.role)) {
      await this.security.record({
        event: 'auth.denied',
        outcome: 'denied',
        reason: 'role_not_permitted',
        actorId: user.id,
        requiredRoles: required,
        sourceIp: request.ip ?? null,
        route: routeOf(request),
        method: request.method,
      });
      throw new ForbiddenException(
        `This action requires one of: ${required.join(', ')}. Your role is ${user.role}.`,
      );
    }

    return true;
  }
}
