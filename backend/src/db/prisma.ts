import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import type { PinoLogger } from 'nestjs-pino';
import type { AppConfig } from '../config/configuration';
import { describeDatabaseError, sanitizeLogText } from '../common/logging/sanitize';

/**
 * The connection string, with the session's time zone set.
 *
 * This is not a preference, and it is not about tidiness.
 *
 * The pg adapter writes a timestamp as the wall clock of its UTC day,
 * with no offset on it, and Postgres reads that literal in the session's
 * time zone. In a session that is not UTC, the instant that lands on
 * disk is not the instant the application meant: a database whose
 * sessions are in Asia/Calcutta stores every timestamp the application
 * writes 5h30m in the past.
 *
 * The error is invisible, because the same rule reads the value back and
 * hands over the wall clock again. The two mistakes cancel, and the
 * value on disk is the only thing that is wrong. It was found by
 * comparing what the adapter stored with what node-postgres stored for
 * the same instant.
 *
 * node-postgres did not have this problem: it sent the offset with the
 * value, so it was right in any session. The adapter does not, so the
 * session is made UTC instead, and then the wall clock is the right one.
 *
 * The setting is in the startup options rather than in a `SET` sent
 * afterwards, because the startup options are applied before the session
 * can run a statement, and a `SET` sent afterwards is a statement that
 * races the first query the application makes.
 *
 * A connection string this cannot do is refused rather than passed
 * through. A connection string it cannot read is one whose session would
 * quietly not be UTC, and the failure that follows is a timestamp
 * nobody notices until it is in the audit trail.
 */
export function withUtcTimeZone(connectionString: string): string {
  let url: URL;

  try {
    url = new URL(connectionString);
  } catch {
    /**
     * A libpq keyword/value string (`host=... dbname=...`) cannot carry
     * the setting, and a session that is not UTC stores every timestamp
     * the application writes 5h30m in the past. The read-back hands the
     * same wall clock back, so the two mistakes cancel and nothing says
     * so. A loud failure here is worth an hour of somebody's afternoon.
     */
    throw new Error(
      'The database connection string must be a postgres:// URL, so that the ' +
        'session time zone can be set to UTC. A libpq keyword/value string ' +
        'cannot carry it, and a session that is not UTC stores every ' +
        'timestamp the application writes 5h30m in the past.',
    );
  }

  /**
   * The timezone is forced, not merged.
   *
   * A connection string that already carries a timezone is either wrong
   * (the adapter needs UTC) or harmless (it was UTC already), and in
   * neither case is it a reason to leave the session where it is. Any
   * other startup option is kept: an operator who set one meant it.
   */
  const existing = url.searchParams.get('options') ?? '';

  const kept = existing
    .replace(/(^|\s)-c\s+timezone=\S+/g, ' ')
    .replace(/(^|\s)timezone=\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  url.searchParams.set(
    'options',
    [kept, '-c timezone=UTC'].filter(Boolean).join(' '),
  );

  return url.toString();
}

/**
 * The two Prisma clients.
 *
 * There are two because there are two roles. The application role owns
 * nothing and every Row Level Security policy applies to it. The identity
 * role carries BYPASSRLS and is granted on the three tables the auth path
 * needs before it knows who the user is. One client cannot be both, so
 * there are two, and the second one is a separate token
 * (`IDENTITY_DB`) that only the auth path injects.
 *
 * The connection is a `pg` pool rather than Prisma's own, for two
 * reasons. The pool is ours, so the error handler that keeps a database
 * restart from taking the process down can be attached to it. And an
 * interactive transaction has to hold one connection for its whole
 * lifetime, which is what `withUser` depends on to scope the queries
 * inside it to one user.
 *
 * There is a third reason, and it is about how Prisma writes.
 *
 * **A write that does not need the row back is `updateMany`, not
 * `update`.** Prisma compiles `update` to `UPDATE ... RETURNING <every
 * column>`, and Postgres applies the table's SELECT policy to what a
 * RETURNING gives back. A row the caller may not read therefore returns
 * nothing, which Prisma turns into a P2025, which is not an
 * `HttpException` and so is answered with a 500 rather than the refusal
 * the caller should get.
 *
 * The statement the application used to write had no RETURNING: it
 * affected the rows it matched, it reported nothing, and it did not fail
 * when that was zero of them. `updateMany` is that statement. `update`
 * is for the writes that do want the row back, and for those the
 * read-back is the point.
 */
export function createPrismaClient(
  connectionString: string,
  logger: PinoLogger,
  poolName: 'application' | 'identity',
): { client: PrismaClient; pool: Pool } {
  const pool = new Pool({
    connectionString: withUtcTimeZone(connectionString),
    max: poolName === 'application' ? 10 : 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  // A pool-level error, for example the database restarting during local
  // development, must not take the process down.
  pool.on('error', (error) => {
    /**
     * A pool-level error, for example the database restarting.
     *
     * The error is reduced before it is written: a database error carries
     * the statement that failed and the address of the server, and neither
     * belongs in a log.
     */
    logger.error({
      event: 'db.pool_error',
      outcome: 'error',
      pool: poolName,
      ...describeDatabaseError(error),
    });
  });

  const client = new PrismaClient({
    adapter: new PrismaPg(pool),
    log: [
      {
        emit: 'event',
        level: 'warn',
      },
      {
        emit: 'event',
        level: 'error',
      },
    ],
  });

  /**
   * Prisma's own warnings and errors.
   *
   * They are events rather than output, so that they go through this
   * application's logger and come out as the structured lines everything
   * else comes out as. The message is sanitized before it is written,
   * because Prisma's messages can carry the statement that produced
   * them, and a statement can carry a value that is a secret.
   */
  client.$on('warn', (event) => {
    logger.warn({
      event: 'db.warn',
      outcome: 'warn',
      pool: poolName,
      message: sanitizeLogText(String(event.message)),
    });
  });

  client.$on('error', (event) => {
    logger.error({
      event: 'db.error',
      outcome: 'error',
      pool: poolName,
      message: sanitizeLogText(String(event.message)),
    });
  });

  return { client, pool };
}

/** The client for the application role. */
export function createApplicationClient(
  config: AppConfig,
  logger: PinoLogger,
): { client: PrismaClient; pool: Pool } {
  return createPrismaClient(config.databaseUrl, logger, 'application');
}

/** The client for the privileged identity role. */
export function createIdentityClient(
  config: AppConfig,
  logger: PinoLogger,
): { client: PrismaClient; pool: Pool } {
  return createPrismaClient(config.identityDatabaseUrl, logger, 'identity');
}
