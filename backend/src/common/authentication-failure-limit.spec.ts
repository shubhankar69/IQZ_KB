import { describe, expect, it } from 'vitest';
import { loadConfig, type AppConfig } from '../config/configuration';
import { AuthenticationFailureLimit } from './authentication-failure-limit';

/**
 * The window of refused credentials.
 *
 * The thing under test is the bound: a caller that keeps sending a
 * credential the server will not accept is answered without the
 * signature verification that answering it properly would cost, and a
 * caller whose credential merely expired is not counted at all.
 */

/**
 * A configuration with the given limits.
 */
function configWith(limits: Record<string, number>): AppConfig {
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
    RATE_LIMIT_WINDOW_SECONDS: '60',
    RATE_LIMIT_OVERALL: '300',
    RATE_LIMIT_ROUTE: '60',
    RATE_LIMIT_SEARCH: '30',
    RATE_LIMIT_DETECT: '20',
    RATE_LIMIT_NEAR_DUPLICATES: '10',
    RATE_LIMIT_DUPLICATE_CHECK: '20',
    RATE_LIMIT_COMMENT: '20',
    RATE_LIMIT_ARTICLE_WRITE: '30',
    RATE_LIMIT_ATTACHMENT_WRITE: '20',
    RATE_LIMIT_ADMIN_WRITE: '10',
    RATE_LIMIT_HEALTH: '600',
    RATE_LIMIT_AUTHENTICATION_FAILURE: '20',
  };

  for (const [name, value] of Object.entries(limits)) {
    env[`RATE_LIMIT_${name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()}`] = String(value);
  }

  return loadConfig(env);
}

describe('the window of refused credentials', () => {
  it('lets a caller through until the limit is reached', () => {
    const limit = new AuthenticationFailureLimit(
      configWith({ AUTHENTICATION_FAILURE: 3 }),
    );

    // The first two failures are inside the allowance, so the caller is
    // still answered properly.
    limit.record('10.0.0.1');
    expect(limit.exceeded('10.0.0.1').exceeded).toBe(false);

    limit.record('10.0.0.1');
    expect(limit.exceeded('10.0.0.1').exceeded).toBe(false);

    // The third is the last one inside it, and the one after it is
    // refused before it is verified.
    limit.record('10.0.0.1');
    expect(limit.exceeded('10.0.0.1').exceeded).toBe(true);
  });

  it('refuses a caller that has made too many failed attempts', () => {
    const limit = new AuthenticationFailureLimit(
      configWith({ AUTHENTICATION_FAILURE: 3 }),
    );

    for (let attempt = 0; attempt < 3; attempt += 1) {
      limit.record('10.0.0.1');
    }

    expect(limit.exceeded('10.0.0.1').exceeded).toBe(true);
  });

  it('says how long the caller has to wait', () => {
    const limit = new AuthenticationFailureLimit(
      configWith({ AUTHENTICATION_FAILURE: 1, WINDOW_SECONDS: 60 }),
    );

    limit.record('10.0.0.1');

    const over = limit.exceeded('10.0.0.1');
    expect(over.exceeded).toBe(true);
    expect(over.retryAfterSeconds).toBeGreaterThan(0);
    expect(over.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it('counts each address on its own', () => {
    const limit = new AuthenticationFailureLimit(
      configWith({ AUTHENTICATION_FAILURE: 1 }),
    );

    limit.record('10.0.0.1');

    expect(limit.exceeded('10.0.0.1').exceeded).toBe(true);
    expect(limit.exceeded('10.0.0.2').exceeded).toBe(false);
  });

  it('forgets a window once it has passed', async () => {
    const limit = new AuthenticationFailureLimit(
      configWith({ AUTHENTICATION_FAILURE: 1, WINDOW_SECONDS: 1 }),
    );

    limit.record('10.0.0.1');
    expect(limit.exceeded('10.0.0.1').exceeded).toBe(true);

    // The window is a second long, so waiting for it to pass is a wait
    // the test makes rather than a wait it guesses at.
    await new Promise((resolve) => setTimeout(resolve, 1_100));

    expect(limit.exceeded('10.0.0.1').exceeded).toBe(false);
  });
});
