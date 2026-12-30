import { createHash } from 'node:crypto';
import { ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerGenerateKeyFunction,
  type ThrottlerGetTrackerFunction,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import {
  type RateLimitName,
  type RateLimits,
} from '@iqz-kb/shared';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/configuration';
import type { AuthenticatedUser } from './authenticated-user';
import { routeOf } from './logging/route';
import { SecurityAuditLoggerService } from './security-audit-logger.service';

/**
 * The name of the bucket that counts one route at a time.
 *
 * The name matters for the headers. The throttler writes `Retry-After`
 * without a suffix for the bucket it calls `default` and
 * `Retry-After-<name>` for every other. The route bucket is the one whose
 * limit a caller is most likely to reach, so it is the one that owns the
 * plain header, and the guard below writes that same header for every
 * refusal whichever bucket filled.
 */
export const ROUTE_THROTTLER = 'default';

/**
 * The name of the bucket that counts everything a caller does.
 */
export const OVERALL_THROTTLER = 'overall';

/**
 * The limits in force.
 *
 * The numbers come from the configuration, so a deployment sets them in
 * the environment rather than in the code. The application holds none of
 * its own.
 *
 * The holder is a module-level variable because a decorator cannot be
 * given anything else: what a decorator carries is read when the class is
 * defined, long before there is a request to read a configuration from.
 * The decorators therefore carry a function that asks for the limit by
 * name, and the function reads the holder when the request arrives. The
 * guard publishes the configured limits when it is built, which is before
 * the application serves anything, so the holder is never read before it
 * is written.
 */
let active: RateLimits | undefined;

/**
 * The limits that apply from now on.
 */
export function useRateLimits(limits: RateLimits): void {
  active = limits;
}

/**
 * The limits in force.
 */
export function rateLimits(): RateLimits {
  if (!active) {
    throw new Error('The rate limits have not been read from the configuration yet.');
  }

  return active;
}

/**
 * The limit and the window for one named limit.
 *
 * This is what a route's `@Throttle` decorator carries. Both values are
 * functions, so they are read when the request arrives rather than when
 * the class is defined, which is what makes the limits configurable.
 */
export function throttleLimit(name: RateLimitName): { limit: () => number; ttl: () => number } {
  return {
    limit: () => rateLimits()[name],
    ttl: () => rateLimits().windowSeconds * 1000,
  };
}

/**
 * Who a request is counted against.
 *
 * The user, when the principal has been resolved. The token it carries,
 * when it has not, and the address it came from when there is no token
 * either.
 *
 * The middle case is the one worth explaining. The throttle guard runs
 * after the guard that resolves the principal, so in normal operation the
 * first case is the only one that happens. The token is the fallback so
 * that a request is still bounded if that order is ever disturbed: the
 * limit then follows the token for as long as it lives, which is weaker
 * than following the user, but is better than not being bounded at all.
 */
export const userTracker: ThrottlerGetTrackerFunction = (req) => {
  const user = req.user as AuthenticatedUser | undefined;

  if (user?.id) return `user:${user.id}`;

  const token = bearerToken(req);
  if (token) return `token:${sha256(token)}`;

  return `ip:${req.ip ?? 'unknown'}`;
};

/**
 * Which bucket a hit belongs to.
 *
 * The overall bucket is the same for every route, so that a caller who
 * spreads the same work over forty routes is still stopped. The route
 * bucket is per route, so that one expensive route cannot spend the
 * whole allowance of the cheap ones beside it.
 */
export const throttleKey: ThrottlerGenerateKeyFunction = (context, tracker, name) => {
  const scope = name === OVERALL_THROTTLER ? 'all' : scopeOf(context);
  return `${name}|${scope}|${tracker}`;
};

/**
 * How the API is limited.
 *
 * The two buckets are both counted for every request. The route bucket
 * is the one a `@Throttle` decorator on a route tightens, and the
 * overall bucket is the one nothing overrides: it is the ceiling on how
 * much of the API one caller may use in total.
 */
export const throttleOptions: ThrottlerModuleOptions = {
  throttlers: [
    {
      name: ROUTE_THROTTLER,
      ...throttleLimit('route'),
    },
    {
      name: OVERALL_THROTTLER,
      ...throttleLimit('overall'),
    },
  ],
  getTracker: userTracker,
  generateKey: throttleKey,
  errorMessage: 'Too many requests. Try again in a moment.',
};

/**
 * The guard that does the limiting.
 *
 * It is the stock guard with two things added. It publishes the
 * configured limits when it is built, which is before the application
 * serves anything, so that the decorators on the routes read the numbers
 * the deployment asked for. And it writes a plain `Retry-After` header on
 * every refusal: the stock guard writes that header for the bucket it
 * calls `default` and a suffixed header for the others, so a caller held
 * back by the overall bucket would be told when to return under a name it
 * does not know to read.
 */
@Injectable()
export class ApiThrottleGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly security: SecurityAuditLoggerService,
  ) {
    super(options, storage, reflector);

    useRateLimits(config.rateLimits);
  }

  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const { req, res } = this.getRequestResponse(context);

    this.setResponseHeader(res, 'Retry-After', detail.timeToBlockExpire);

    /**
     * The refusal is written down.
     *
     * The throttler is the only thing between the API and a caller who
     * has decided to ask for everything, all the time, so a caller who
     * is being held back is exactly what somebody watching wants to see.
     *
     * The tracker is reported by kind rather than by value: the value
     * for a token is a hash of the token, and a hash of a credential is
     * not something to put in a log when the user id and the address
     * are already there.
     */
    await this.security.record({
      event: 'ratelimit.exceeded',
      outcome: 'denied',
      reason: 'rate_limit_exceeded',
      bucket: bucketOf(detail),
      tracker: trackerKindOf(detail),
      limit: detail.limit,
      windowSeconds: Math.round(detail.ttl / 1000),
      actorId: (req as { user?: AuthenticatedUser }).user?.id ?? null,
      sourceIp: req.ip ?? null,
      route: routeOf(req),
      method: req.method,
    });

    await super.throwThrottlingException(context, detail);
  }
}

/**
 * The bucket that filled.
 *
 * The key is the bucket, the scope and the tracker, in that order, so
 * the bucket is what comes before the first separator.
 */
function bucketOf(detail: ThrottlerLimitDetail): string {
  const [bucket] = detail.key.split('|');
  return bucket ?? 'unknown';
}

/**
 * What the request was counted against.
 *
 * The kind and not the value: the value for a token is a hash of the
 * token, and a hash of a credential does not belong in a log.
 */
function trackerKindOf(detail: ThrottlerLimitDetail): string {
  if (detail.tracker.startsWith('user:')) return 'user';
  if (detail.tracker.startsWith('token:')) return 'token';
  return 'ip';
}

/**
 * The scope a bucket counts.
 *
 * The name of the controller and the name of the handler, which between
 * them identify one route. This is a key rather than a record: it says
 * which bucket a request is counted against and never reaches a log.
 */
function scopeOf(context: ExecutionContext): string {
  return `${context.getClass().name}.${context.getHandler().name}`;
}

/**
 * The bearer token a request carries, if it carries one.
 */
function bearerToken(req: Record<string, unknown>): string | undefined {
  const header = (req.headers as Record<string, string> | undefined)?.authorization;

  if (!header || !header.startsWith('Bearer ')) return undefined;

  const token = header.slice('Bearer '.length).trim();
  return token || undefined;
}

/**
 * A short, stable name for a token.
 *
 * The token itself is not put in a key: it is long, and a key is held in
 * memory for the length of a window.
 */
function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
