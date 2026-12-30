import { describe, expect, it } from 'vitest';
import {
  RATE_LIMIT_NAMES,
  rateLimitEnvName,
  type RateLimitName,
} from '@iqz-kb/shared';
import { envSchema, loadConfig } from './configuration';

/**
 * The rate limits in the environment.
 *
 * The application holds no numbers for the limits, so the environment is
 * the only place they are written down. That makes two things worth
 * checking: that the variables in the schema are exactly the ones the
 * limits are named after, and that the configuration reads them into the
 * limits the code then uses.
 */

/**
 * The limits a test runs against.
 */
const limitValues: Record<RateLimitName, number> = {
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
 * A valid environment, with the rate limits stated.
 */
function environment(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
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
    env[rateLimitEnvName(name)] = String(limitValues[name]);
  }

  return { ...env, ...overrides };
}

describe('the rate limits in the environment', () => {
  it('has one variable for every limit, and no others', () => {
    const declared = Object.keys(envSchema.shape).filter((key) => key.startsWith('RATE_LIMIT_'));

    expect(declared.sort()).toEqual(RATE_LIMIT_NAMES.map(rateLimitEnvName).sort());
  });

  it('reads the limits out of the environment', () => {
    const config = loadConfig(
      environment({
        RATE_LIMIT_SEARCH: '5',
        RATE_LIMIT_OVERALL: '120',
        RATE_LIMIT_WINDOW_SECONDS: '30',
      }),
    );

    expect(config.rateLimits.search).toBe(5);
    expect(config.rateLimits.overall).toBe(120);
    expect(config.rateLimits.windowSeconds).toBe(30);
  });

  it('refuses to start without them', () => {
    // The application has no numbers of its own, so a deployment that
    // states none does not start. That is the same rule the database
    // URLs and the Keycloak settings follow.
    const env = environment();
    delete env.RATE_LIMIT_SEARCH;

    expect(() => loadConfig(env)).toThrow(/RATE_LIMIT_SEARCH/);
  });

  it('refuses a limit that is not a number', () => {
    expect(() => loadConfig(environment({ RATE_LIMIT_SEARCH: 'often' }))).toThrow(
      /RATE_LIMIT_SEARCH/,
    );
  });
});
