import { z } from 'zod';
import type { RateLimits } from '@iqz-kb/shared';

/**
 * Environment schema. The application refuses to boot with an invalid
 * configuration rather than failing at the first request.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(3000),

  /**
   * How loud the log is.
   *
   * The application writes structured JSON to stdout, and this says how
   * much of it is written. It is left unset so that the answer follows
   * the environment: a production deployment says `info` and a development
   * one says `debug`. A deployment that states it says what it means,
   * which is the only reason the variable exists.
   *
   * The levels are pino's, in pino's order of severity.
   */
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .optional(),
  /**
   * Whether the log is written for a person rather than for a machine.
   *
   * The pretty form is for a developer watching a terminal. It is off by
   * default everywhere else, because the form a log collector has to
   * parse is not the form a person wants to read.
   */
  LOG_PRETTY: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),

  DATABASE_URL: z.string().min(1),
  DATABASE_MIGRATION_URL: z.string().min(1).optional(),
  /**
   * The privileged identity connection. It uses a role with BYPASSRLS, which
   * is what lets the auth path read and provision the user row before it
   * knows who the user is. It is granted on the identity tables only.
   */
  IDENTITY_DATABASE_URL: z.string().min(1),

  KEYCLOAK_BASE_URL: z.string().url(),
  KEYCLOAK_REALM: z.string().min(1),
  KEYCLOAK_CLIENT_ID: z.string().min(1),
  /**
   * The SPA is a public client, so there is no client secret. The
   * authorization-code exchange happens between the browser and the API,
   * which then holds the refresh token in an HttpOnly cookie (IQZ-012).
   */
  KEYCLOAK_EXPECTED_AUDIENCE: z.string().optional(),
  /**
   * Whether a realm role may stand in for a client role.
   *
   * Off by default, and it should stay off. The realm is shared with
   * another application, so a realm role named `admin` is ambiguous
   * there, and reading them is what let a user created for another
   * application be provisioned as a `developer` of this one.
   *
   * A deployment whose realm really does hold this application's roles
   * can turn it on. Nothing else does.
   */
  KEYCLOAK_ALLOW_REALM_ROLES: z.coerce.boolean().optional().default(false),

  APP_PUBLIC_URL: z.string().url(),

  /**
   * The session cookie.
   *
   * It holds the refresh token, so it is HttpOnly: no script in the
   * origin can read it. It is scoped to the session routes, because the
   * application routes are authenticated with the bearer token and have
   * no use for it.
   *
   * `SameSite=Strict` means the cookie is not sent on a request from
   * another site at all, which is what keeps a cross-site page from
   * using it. `none` is only for a deployment where the SPA and the API
   * are on different sites, and it needs `Secure` and an origin check on
   * the session routes.
   */
  SESSION_COOKIE_NAME: z.string().min(1).default('iqz-kb-session'),
  SESSION_COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  SESSION_COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SESSION_COOKIE_PATH: z.string().min(1).default('/api/auth'),

  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(300),

  ATTACHMENT_MAX_BYTES: z.coerce.number().int().positive().default(25 * 1024 * 1024),
  ATTACHMENT_MAX_FILES_PER_ARTICLE: z.coerce.number().int().positive().default(5),

  /**
   * How long the search analytics are kept.
   *
   * The rows say which articles a search surfaced and which of them were
   * opened. Once a search is old enough that nobody is going to click
   * anything in it, the row is worth nothing to anybody and is pure cost
   * to every later search, so it is removed.
   */
  SEARCH_RETENTION_DAYS: z.coerce.number().int().positive().default(90),

  /**
   * How long the audit log is kept.
   *
   * The audit log is the record of what an administrator did, so it is
   * kept for years rather than days. Three years is the default because
   * that is the shortest window most of the obligations this system
   * serves ask for, and a log that is kept for longer than anybody asked
   * for is a log nobody reads and a liability nobody wanted.
   */
  AUDIT_RETENTION_DAYS: z.coerce.number().int().positive().default(1095),

  /**
   * The rate limits.
   *
   * Every request is counted against the overall allowance and against
   * the allowance of the route it used.
   *
   * There are no defaults here. The application holds no opinion about
   * the rates: a deployment states them, and a deployment that states
   * none does not start, which is the same rule the database URLs and
   * the Keycloak settings follow. The names are the names of the limits
   * in the shared package, and `configuration.spec.ts` checks that the
   * variables here are exactly the ones those names stand for.
   */
  RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive(),
  RATE_LIMIT_OVERALL: z.coerce.number().int().positive(),
  RATE_LIMIT_ROUTE: z.coerce.number().int().positive(),
  RATE_LIMIT_SEARCH: z.coerce.number().int().positive(),
  RATE_LIMIT_DETECT: z.coerce.number().int().positive(),
  RATE_LIMIT_NEAR_DUPLICATES: z.coerce.number().int().positive(),
  RATE_LIMIT_DUPLICATE_CHECK: z.coerce.number().int().positive(),
  RATE_LIMIT_COMMENT: z.coerce.number().int().positive(),
  RATE_LIMIT_ARTICLE_WRITE: z.coerce.number().int().positive(),
  RATE_LIMIT_ATTACHMENT_WRITE: z.coerce.number().int().positive(),
  RATE_LIMIT_ADMIN_WRITE: z.coerce.number().int().positive(),
  RATE_LIMIT_HEALTH: z.coerce.number().int().positive(),
  RATE_LIMIT_AUTHENTICATION_FAILURE: z.coerce.number().int().positive(),
});

type Env = z.infer<typeof envSchema>;

/**
 * The levels the log is written at.
 *
 * They are pino's, in pino's order of severity: `fatal` is the most
 * severe and `trace` the least. A level is written when it is at least
 * as severe as the one the application is set to.
 */
type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

/**
 * The level a deployment gets when it does not say.
 *
 * A production deployment gets `info`: enough to see what happened and
 * not enough to drown in it. Everywhere else gets `debug`, because a
 * developer wants the detail and there is no cost to it.
 */
function defaultLogLevel(nodeEnv: Env['NODE_ENV']): LogLevel {
  return nodeEnv === 'production' ? 'info' : 'debug';
}

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  /**
   * The lowest level of log that is written.
   *
   * A level is written when it is at least as severe as this one, so
   * `info` writes `info`, `warn` and `error`, and `silent` writes
   * nothing at all.
   */
  logLevel: LogLevel;
  /**
   * Whether the log is written in the form a person reads.
   */
  logPretty: boolean;
  databaseUrl: string;
  databaseMigrationUrl: string;
  identityDatabaseUrl: string;
  keycloak: {
    baseUrl: string;
    realm: string;
    /** The public client the SPA authenticates against. */
    clientId: string;
    /** The issuer the API accepts tokens from. */
    issuer: string;
    /** The JWK set the API verifies token signatures against. */
    jwksUri: string;
    /** The audience the API requires in the `aud` claim. */
    expectedAudience: string;
    /**
     * Whether a realm role may stand in for a client role.
     *
     * Off by default. The realm is shared with another application, so a
     * realm role is not this application's to read.
     */
    allowRealmRoles: boolean;
    /** Where the session endpoints exchange codes and refresh tokens. */
    tokenEndpoint: string;
    /** Where a token is revoked at sign-out. */
    revocationEndpoint: string;
    /** Where the SSO session is ended at sign-out. */
    endSessionEndpoint: string;
  };
  appPublicUrl: string;
  /**
   * The session cookie.
   *
   * It carries the refresh token, which the browser cannot read. The
   * session routes are the only ones that read it.
   */
  session: {
    cookieName: string;
    cookiePath: string;
    cookieSecure: boolean;
    cookieSameSite: 'strict' | 'lax' | 'none';
    /** The callback the authorization code is exchanged against. */
    redirectUri: string;
  };
  storage: {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
    signedUrlTtlSeconds: number;
  };
  attachments: {
    maxBytes: number;
    maxFilesPerArticle: number;
  };
  /** How long the search analytics rows are kept, in days. */
  searchRetentionDays: number;
  /** How long the audit log is kept, in days. */
  auditRetentionDays: number;
  /** The rate limits, and the window they are counted over. */
  rateLimits: RateLimits;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  const e = parsed.data;
  const baseUrl = e.KEYCLOAK_BASE_URL.replace(/\/$/, '');

  return {
    nodeEnv: e.NODE_ENV,
    port: e.API_PORT,
    logLevel: e.LOG_LEVEL ?? defaultLogLevel(e.NODE_ENV),
    logPretty: e.LOG_PRETTY ?? e.NODE_ENV === 'development',
    databaseUrl: e.DATABASE_URL,
    databaseMigrationUrl: e.DATABASE_MIGRATION_URL ?? e.DATABASE_URL,
    identityDatabaseUrl: e.IDENTITY_DATABASE_URL,
    keycloak: {
      baseUrl,
      realm: e.KEYCLOAK_REALM,
      clientId: e.KEYCLOAK_CLIENT_ID,
      issuer: `${baseUrl}/realms/${e.KEYCLOAK_REALM}`,
      jwksUri: `${baseUrl}/realms/${e.KEYCLOAK_REALM}/protocol/openid-connect/certs`,
      // Keycloak's default is to put the issuing client id in `aud`, so the
      // audience check defaults to the client the SPA uses.
      expectedAudience: e.KEYCLOAK_EXPECTED_AUDIENCE ?? e.KEYCLOAK_CLIENT_ID,
      allowRealmRoles: e.KEYCLOAK_ALLOW_REALM_ROLES,
      tokenEndpoint: `${baseUrl}/realms/${e.KEYCLOAK_REALM}/protocol/openid-connect/token`,
      revocationEndpoint: `${baseUrl}/realms/${e.KEYCLOAK_REALM}/protocol/openid-connect/revoke`,
      endSessionEndpoint: `${baseUrl}/realms/${e.KEYCLOAK_REALM}/protocol/openid-connect/logout`,
    },
    appPublicUrl: e.APP_PUBLIC_URL.replace(/\/$/, ''),
    session: {
      cookieName: e.SESSION_COOKIE_NAME,
      cookiePath: e.SESSION_COOKIE_PATH,
      cookieSecure: e.SESSION_COOKIE_SECURE,
      cookieSameSite: e.SESSION_COOKIE_SAMESITE,
      /**
       * The callback the code is exchanged against. It has to be the
       * same URL the browser was sent to, so the SPA's origin and
       * `APP_PUBLIC_URL` have to agree.
       */
      redirectUri: `${e.APP_PUBLIC_URL.replace(/\/$/, '')}/login`,
    },
    storage: {
      endpoint: e.S3_ENDPOINT,
      region: e.S3_REGION,
      bucket: e.S3_BUCKET,
      accessKeyId: e.S3_ACCESS_KEY_ID,
      secretAccessKey: e.S3_SECRET_ACCESS_KEY,
      forcePathStyle: e.S3_FORCE_PATH_STYLE,
      signedUrlTtlSeconds: e.SIGNED_URL_TTL_SECONDS,
    },
    attachments: {
      maxBytes: e.ATTACHMENT_MAX_BYTES,
      maxFilesPerArticle: e.ATTACHMENT_MAX_FILES_PER_ARTICLE,
    },
    searchRetentionDays: e.SEARCH_RETENTION_DAYS,
    auditRetentionDays: e.AUDIT_RETENTION_DAYS,
    rateLimits: {
      windowSeconds: e.RATE_LIMIT_WINDOW_SECONDS,
      overall: e.RATE_LIMIT_OVERALL,
      route: e.RATE_LIMIT_ROUTE,
      search: e.RATE_LIMIT_SEARCH,
      detect: e.RATE_LIMIT_DETECT,
      nearDuplicates: e.RATE_LIMIT_NEAR_DUPLICATES,
      duplicateCheck: e.RATE_LIMIT_DUPLICATE_CHECK,
      comment: e.RATE_LIMIT_COMMENT,
      articleWrite: e.RATE_LIMIT_ARTICLE_WRITE,
      attachmentWrite: e.RATE_LIMIT_ATTACHMENT_WRITE,
      adminWrite: e.RATE_LIMIT_ADMIN_WRITE,
      health: e.RATE_LIMIT_HEALTH,
      authenticationFailure: e.RATE_LIMIT_AUTHENTICATION_FAILURE,
    },
  };
}
