import { fakeSecurityAudit } from './testing/log-doubles';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Throttle, ThrottlerException, ThrottlerStorageService } from '@nestjs/throttler';
import { describe, expect, it } from 'vitest';
import {
  RATE_LIMIT_NAMES,
  rateLimitEnvName,
  type RateLimitName,
  type RateLimits,
} from '@iqz-kb/shared';
import { loadConfig, type AppConfig } from '../config/configuration';
import type { AuthenticatedUser } from './authenticated-user';
import {
  ApiThrottleGuard,
  OVERALL_THROTTLER,
  ROUTE_THROTTLER,
  rateLimits,
  throttleKey,
  throttleOptions,
  useRateLimits,
  userTracker,
} from './throttle';
import { SearchController } from '../modules/search/search.controller';
import { TagsController } from '../modules/tags/tags.controller';
import { HealthController } from '../modules/observability/health.controller';

/**
 * The rate limit.
 *
 * The limit is the thing that stops the rate at which the server is
 * worked from being the caller's to choose, so what is under test is that
 * it counts, that it counts per user rather than per address, that the
 * routes which cost the most are the ones with the least allowance, and
 * that the numbers come from the configuration rather than from the code.
 *
 * The guard is exercised directly rather than through an HTTP server: it
 * is a guard, it takes a context and a request, and a context can be
 * built from a request without a socket.
 */

const user: AuthenticatedUser = {
  id: '00000000-0000-4000-8000-000000000001',
  keycloakSub: 'test',
  email: 'test@iqz.test',
  displayName: 'Test',
  role: 'developer',
  clientIds: [],
};

/**
 * The limits the tests run against.
 *
 * The application holds no numbers, so the test states an environment and
 * lets the configuration read the limits out of it, exactly as it does
 * at startup.
 */
const defaultLimits: RateLimits = {
  windowSeconds: 60,
  overall: 300,
  route: 60,
  search: 30,
  detect: 20,
  nearDuplicates: 10,
  duplicateCheck: 20,
  comment: 20,
  articleWrite: 30,
  attachmentWrite: 20,
  adminWrite: 10,
  health: 600,
  authenticationFailure: 20,
};

/**
 * A configuration with the given limits.
 *
 * The environment is built from the names, so a limit that is added to
 * the contract is required here too.
 */
function configWith(limits: Partial<Record<RateLimitName, number>> = {}): AppConfig {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    API_PORT: '3000',
    DATABASE_URL: 'postgres://app@localhost:5432/iqz_kb',
    IDENTITY_DATABASE_URL: 'postgres://identity@localhost:5432/iqz_kb',
    KEYCLOAK_BASE_URL: 'http://localhost:8080',
    KEYCLOAK_REALM: 'dev-realm',
    KEYCLOAK_CLIENT_ID: 'iqz-kb-web',
    APP_PUBLIC_URL: 'http://localhost:5173',
    S3_ENDPOINT: 'http://localhost:9000',
    S3_BUCKET: 'iqz-kb-attachments',
    S3_ACCESS_KEY_ID: 'minioadmin',
    S3_SECRET_ACCESS_KEY: 'minioadmin',
  };

  for (const name of RATE_LIMIT_NAMES) {
    env[rateLimitEnvName(name)] = String(limits[name] ?? defaultLimits[name]);
  }

  return loadConfig(env);
}

/**
 * A route with no limit of its own, so that the limits under test are
 * the ones the module sets.
 */
class PlainRoute {
  handler() {
    return null;
  }
}

/**
 * A route whose own limit is higher than the overall one, so that the
 * overall limit is the one that fills first.
 */
class WideRoute {
  @Throttle({ default: { limit: 10_000, ttl: 60_000 } })
  handler() {
    return null;
  }
}

/**
 * A second route with a wide limit of its own.
 */
class OtherWideRoute {
  @Throttle({ default: { limit: 10_000, ttl: 60_000 } })
  handler() {
    return null;
  }
}

/**
 * A request, and a context that carries it.
 *
 * The route the context points at is the one whose bucket is counted, so
 * it is a parameter.
 */
function requestContext(
  options: { user?: AuthenticatedUser; token?: string; ip?: string } = {},
  route: object = PlainRoute,
  handlerName = 'handler',
) {
  const headers: Record<string, string> = {};

  const prototype = (route as { prototype: Record<string, unknown> }).prototype;

  const request = {
    user: options.user,
    ip: options.ip ?? '127.0.0.1',
    headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
  };

  const response = {
    setHeader: (name: string, value: string | number) => {
      headers[name] = String(value);
    },
  };

  const context = {
    getHandler: () => prototype[handlerName],
    getClass: () => route,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;

  return { context, headers, request };
}

/**
 * A guard with the given limits in force.
 *
 * The guard publishes the limits it is given when it is built, which is
 * what puts the configured numbers in front of the routes.
 */
function guard(limits: Partial<Record<RateLimitName, number>> = {}) {
  const instance = new ApiThrottleGuard(
    throttleOptions,
    new ThrottlerStorageService(),
    new Reflector(),
    configWith(limits),
    fakeSecurityAudit(),
  );

  return instance;
}

describe('who a request is counted against', () => {
  it('counts the user the guard has resolved', () => {
    const { request, context } = requestContext({ user });

    expect(userTracker(request, context)).toBe(`user:${user.id}`);
  });

  it('counts the token when there is no resolved user', () => {
    const { request, context } = requestContext({ token: 'a-token' });

    expect(userTracker(request, context)).toMatch(/^token:[0-9a-f]{64}$/);
  });

  it('counts the same token the same way every time', () => {
    const first = requestContext({ token: 'a-token' });
    const second = requestContext({ token: 'a-token' });

    expect(userTracker(first.request, first.context)).toBe(
      userTracker(second.request, second.context),
    );
  });

  it('counts the address when there is neither a user nor a token', () => {
    const { request, context } = requestContext({ ip: '10.0.0.7' });

    expect(userTracker(request, context)).toBe('ip:10.0.0.7');
  });
});

describe('which bucket a hit belongs to', () => {
  const context = {
    getHandler: () => PlainRoute.prototype.handler,
    getClass: () => PlainRoute,
  } as unknown as ExecutionContext;

  const other = {
    getHandler: () => WideRoute.prototype.handler,
    getClass: () => WideRoute,
  } as unknown as ExecutionContext;

  it('counts the overall bucket the same for every route', () => {
    expect(throttleKey(context, 'user:1', OVERALL_THROTTLER)).toBe(
      throttleKey(other, 'user:1', OVERALL_THROTTLER),
    );
  });

  it('counts the route bucket per route', () => {
    expect(throttleKey(context, 'user:1', ROUTE_THROTTLER)).not.toBe(
      throttleKey(other, 'user:1', ROUTE_THROTTLER),
    );
  });
});

describe('how often one user may use a route', () => {
  it('allows the calls inside the limit', async () => {
    const throttle = guard();
    const { context } = requestContext({ user });

    for (let i = 0; i < defaultLimits.route; i += 1) {
      await expect(throttle.canActivate(context)).resolves.toBe(true);
    }
  });

  it('refuses the call after the limit', async () => {
    const throttle = guard();
    const { context } = requestContext({ user });

    for (let i = 0; i < defaultLimits.route; i += 1) {
      await throttle.canActivate(context);
    }

    await expect(throttle.canActivate(context)).rejects.toThrow(ThrottlerException);
  });

  it('says when the caller may come back', async () => {
    const throttle = guard();
    const { context, headers } = requestContext({ user });

    for (let i = 0; i < defaultLimits.route; i += 1) {
      await throttle.canActivate(context);
    }

    await expect(throttle.canActivate(context)).rejects.toThrow(ThrottlerException);

    expect(headers['Retry-After']).toBeDefined();
  });

  it('counts each user separately', async () => {
    const throttle = guard();
    const one = requestContext({ user });
    const other = requestContext({
      user: { ...user, id: '00000000-0000-4000-8000-000000000002' },
    });

    for (let i = 0; i < defaultLimits.route; i += 1) {
      await throttle.canActivate(one.context);
    }

    // The allowance is per user, so one user over it does not stop
    // another.
    await expect(throttle.canActivate(other.context)).resolves.toBe(true);
  });
});

describe('how much of the API one user may use in total', () => {
  it('refuses the call that is over the overall limit', async () => {
    const throttle = guard();
    const { context } = requestContext({ user }, WideRoute);

    for (let i = 0; i < defaultLimits.overall; i += 1) {
      await throttle.canActivate(context);
    }

    await expect(throttle.canActivate(context)).rejects.toThrow(ThrottlerException);
  });

  it('counts the routes together, not separately', async () => {
    const throttle = guard();
    const one = requestContext({ user }, WideRoute);
    const other = requestContext({ user }, OtherWideRoute);

    // Half the allowance on one route and half on another fills the same
    // bucket, because the overall bucket is the same for every route.
    // Neither route is anywhere near its own limit.
    for (let i = 0; i < defaultLimits.overall / 2; i += 1) {
      await throttle.canActivate(one.context);
      await throttle.canActivate(other.context);
    }

    await expect(throttle.canActivate(one.context)).rejects.toThrow(ThrottlerException);
  });
});

describe('where the numbers come from', () => {
  it('uses the limits the configuration gives it', async () => {
    const throttle = guard({ route: 3 });
    const { context } = requestContext({ user });

    for (let i = 0; i < 3; i += 1) {
      await expect(throttle.canActivate(context)).resolves.toBe(true);
    }

    // The limit is three, not the sixty the code carries as its default.
    await expect(throttle.canActivate(context)).rejects.toThrow(ThrottlerException);
  });

  it('uses the window the configuration gives it', async () => {
    guard({ windowSeconds: 30 });

    expect(rateLimits().windowSeconds).toBe(30);
  });
});

describe('the limit on each expensive route', () => {
  /**
   * The limit the guard will read for a route.
   *
   * The metadata key is the one the throttler's decorator writes: the
   * name of the setting, then the name of the bucket, with nothing
   * between them. The package does not export it, so it is written out
   * here. A route's own limit wins over the one on its controller, which
   * is how the guard reads it.
   *
   * The value is a function, because the limit is read when the request
   * arrives rather than when the class is defined. That is what makes it
   * configurable.
   */
  function limitOf(handler: object, controller: object): number | undefined {
    const key = `THROTTLER:LIMIT${ROUTE_THROTTLER}`;

    const limit = Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, controller);

    return typeof limit === 'function' ? limit() : limit;
  }

  it('limits a search more tightly than a route in general', () => {
    useRateLimits(defaultLimits);

    expect(limitOf(SearchController.prototype.query, SearchController)).toBe(defaultLimits.search);
  });

  it('limits tag detection more tightly than a route in general', () => {
    useRateLimits(defaultLimits);

    expect(limitOf(TagsController.prototype.detect, TagsController)).toBe(defaultLimits.detect);
  });

  it('limits the near-duplicate worklist more tightly than a route in general', () => {
    useRateLimits(defaultLimits);

    expect(limitOf(TagsController.prototype.nearDuplicates, TagsController)).toBe(
      defaultLimits.nearDuplicates,
    );
  });

  it('takes the number from the configuration, not from the code', () => {
    useRateLimits({ ...defaultLimits, search: 7 });

    expect(limitOf(SearchController.prototype.query, SearchController)).toBe(7);
  });

  it('gives the health routes an allowance of their own', () => {
    useRateLimits(defaultLimits);

    expect(limitOf(HealthController.prototype.ready, HealthController)).toBe(defaultLimits.health);
  });
});

/**
 * The health routes.
 *
 * They are called by the deployment rather than by a caller, and a
 * refusal on them is read as "not ready". So the deployment's own probes
 * must not be able to take the fleet out of rotation, and the allowance
 * of whoever is behind the same address must not be spent by them.
 *
 * The allowance is a bound rather than no bound, because the readiness
 * route asks the database a question.
 */
describe('the health routes', () => {
  it('is allowed well past the limit an ordinary route has', async () => {
    const throttle = guard({ route: 2, overall: 2, health: 20 });
    const { context } = requestContext({ ip: '10.0.0.9' }, HealthController, 'ready');

    for (let i = 0; i < 20; i += 1) {
      await expect(throttle.canActivate(context)).resolves.toBe(true);
    }
  });

  it('does not spend the allowance of the caller behind the same address', async () => {
    const throttle = guard({ route: 10, overall: 2, health: 20 });

    const probes = requestContext({ ip: '10.0.0.9' }, HealthController, 'ready');
    const caller = requestContext({ ip: '10.0.0.9' }, PlainRoute);

    // Ten probes, which is more than the overall allowance of two.
    for (let i = 0; i < 10; i += 1) {
      await throttle.canActivate(probes.context);
    }

    // The caller's own allowance is untouched by them.
    await expect(throttle.canActivate(caller.context)).resolves.toBe(true);
    await expect(throttle.canActivate(caller.context)).resolves.toBe(true);
    await expect(throttle.canActivate(caller.context)).rejects.toThrow(ThrottlerException);
  });

  it('is still bounded', async () => {
    const throttle = guard({ route: 2, overall: 2, health: 3 });
    const { context } = requestContext({ ip: '10.0.0.9' }, HealthController, 'ready');

    for (let i = 0; i < 3; i += 1) {
      await expect(throttle.canActivate(context)).resolves.toBe(true);
    }

    await expect(throttle.canActivate(context)).rejects.toThrow(ThrottlerException);
  });
});
