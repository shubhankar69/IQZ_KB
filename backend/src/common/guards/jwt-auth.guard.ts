import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService } from '../../modules/auth/auth.service';
import { isCountedFailure } from '../../modules/auth/auth.types';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AuthenticatedUser } from '../authenticated-user';
import { SecurityAuditLoggerService } from '../security-audit-logger.service';
import { AuthenticationFailureLimit } from '../authentication-failure-limit';
import { routeOf } from '../logging/route';

/**
 * The SPA holds an access token and sends it as `Authorization: Bearer …`.
 * This guard verifies the token and resolves the principal.
 *
 * It is registered globally, so every route is authenticated unless it is
 * marked `@Public()`.
 *
 * Every refusal is written down. A refusal that is not on the record is
 * a refusal that did not happen, as far as anybody watching is
 * concerned, and a credential that is being tried against the API one
 * request after another looks exactly like a user whose session expired.
 *
 * The refusals are also counted, per address. A request whose token the
 * server cannot accept costs a signature verification before it is
 * answered, so a caller who sends a stream of bad tokens is asking for a
 * stream of verifications. Past the configured number the answer comes
 * without the verification: the request is refused, and the work that
 * would have been done to answer it is not done.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
    private readonly security: SecurityAuditLoggerService,
    private readonly failures: AuthenticationFailureLimit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();

    const header = request.headers.authorization;
    if (!header) {
      await this.refuse(request, 'missing_authorization_header');
      throw new UnauthorizedException('Not signed in');
    }

    if (!header.startsWith('Bearer ')) {
      await this.refuse(request, 'malformed_authorization_header');
      throw new UnauthorizedException('Not signed in');
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      await this.refuse(request, 'missing_authorization_header');
      throw new UnauthorizedException('Not signed in');
    }

    /**
     * The address, and whether it has already made too many refusals.
     *
     * The check is here rather than in the throttle guard because the
     * throttle guard never sees these requests: the throttle guard runs
     * after this one, and this one refuses before it gets there. So the
     * request that a caller may not make is counted here, and the
     * caller who has made too many of them is answered here too.
     */
    const address = request.ip ?? 'unknown';
    const over = this.failures.exceeded(address);

    if (over.exceeded) {
      await this.refuse(request, 'too_many_failed_authentications');

      /**
       * How long to wait.
       *
       * A caller that is held back is told when to come back, the same
       * way the throttle guard tells a caller whose route allowance is
       * used up. Without it the caller has to guess, and a caller that
       * guesses wrong is a caller that keeps the server doing the work
       * the refusal was meant to stop.
       */
      const response = context.switchToHttp().getResponse();
      response.setHeader?.('Retry-After', String(over.retryAfterSeconds));

      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Too many failed sign-in attempts. Try again in a moment.',
          error: 'Too Many Requests',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const resolution = await this.auth.resolveUserFromToken(token);

    if (!resolution.user) {
      const reason = resolution.reason ?? 'invalid_signature';

      /**
       * Only some refusals are counted.
       *
       * An expired token is a session that ran out, and the SPA answers
       * it by refreshing and retrying; a deactivated user is a colleague
       * whose account was closed. Counting those would let a busy
       * morning lock a whole office out of the API, so what is counted is
       * the refusal that means the credential was not acceptable at all.
       */
      if (isCountedFailure(reason)) {
        this.failures.record(address);
      }

      await this.refuse(request, reason, resolution.actorId ?? null);
      throw new UnauthorizedException('Not signed in');
    }

    request.user = resolution.user;
    return true;
  }

  /**
   * Write the refusal down.
   *
   * The reason is a code from a closed vocabulary, and the address is
   * the address the request came from. The token is not here, not even
   * a part of it.
   */
  private async refuse(
    request: Request,
    reason: string,
    actorId: string | null = null,
  ): Promise<void> {
    await this.security.record({
      event: 'auth.login_failed',
      outcome: 'denied',
      reason,
      actorId,
      sourceIp: request.ip ?? null,
      route: routeOf(request),
      method: request.method,
    });
  }
}
