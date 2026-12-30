import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely';
import { Pool } from 'pg';
import type { PinoLogger } from 'nestjs-pino';
import type { AppConfig } from '../config/configuration';
import { describeDatabaseError } from '../common/logging/sanitize';
import type { Database } from './types';

export function createDatabase(config: AppConfig, logger: PinoLogger): Kysely<Database> {
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  // A pool-level error (for example, the database restarting during local
  // development) must not take the process down.
  pool.on('error', (error) => {
    /**
     * A pool-level error, for example the database restarting.
     *
     * The error is reduced before it is written: a database error
     * carries the statement that failed and the address of the server,
     * and neither belongs in a log.
     */
    logger.error({
      event: 'db.pool_error',
      outcome: 'error',
      pool: 'application',
      ...describeDatabaseError(error),
    });
  });

  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
  });
}

/**
 * Run a callback as a specific user, with Row Level Security applied.
 *
 * `app.user_id` is set transaction-locally, so it applies to every query in
 * this transaction and evaporates afterwards. Pooled connections therefore
 * never carry one user's identity into another user's query.
 *
 * This is the single place application queries should go through. Anything
 * that bypasses it runs without RLS.
 */
export async function withUser<T>(
  db: Kysely<Database>,
  userId: string,
  fn: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.user_id', ${userId}, true)`.execute(trx);
    return fn(trx);
  });
}
