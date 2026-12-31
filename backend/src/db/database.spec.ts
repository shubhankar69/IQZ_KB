import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { loadEnvFile } from '../config/env';
import { withUtcTimeZone } from './prisma';
import { withUser } from './database';

loadEnvFile();

/**
 * The transaction the application runs its queries in.
 *
 * Three things are set on it, and each of them has to be on the
 * connection the queries actually run on. They are set transaction-locally
 * so that a pooled connection never carries one caller's identity, or
 * one caller's timeout, into another caller's query.
 */
describe('the transaction a query runs in', () => {
  const appUrl = process.env.DATABASE_URL;
  const migrationUrl = process.env.DATABASE_MIGRATION_URL;
  const hasDatabase = Boolean(appUrl && migrationUrl);

  describe.skipIf(!hasDatabase)('against a database', () => {
    let pool: Pool;
    let db: PrismaClient;
    let admin: Client;
    let userId: string;

    beforeAll(async () => {
      pool = new Pool({ connectionString: withUtcTimeZone(appUrl!) });
      db = new PrismaClient({ adapter: new PrismaPg(pool) });

      admin = new Client({ connectionString: migrationUrl });
      await admin.connect();

      const admins = await admin.query(
        "select id from users where role = 'admin' and deleted_at is null limit 1",
      );
      userId = admins.rows[0].id;
    });

    afterAll(async () => {
      await db.$disconnect();
      await pool.end();
      await admin.end();
    });

    it('runs the user scope on the transaction', async () => {
      const rows = await withUser(
        db,
        userId,
        (tx) => tx.$queryRaw<Array<{ user_id: string }>>`select current_setting('app.user_id', true) as user_id`,
      );

      expect(rows[0].user_id).toBe(userId);
    });

    /**
     * The statement timeout is set on the session, transaction-locally.
     *
     * It is here so that a query which has stopped being a query does
     * not hold a connection for ever, and it is transaction-local so
     * that it covers the statements this transaction makes and not the
     * maintenance sweeps, which are allowed to run long.
     */
    it('sets a statement timeout on the transaction', async () => {
      const rows = await withUser(db, userId, (tx) => tx.$queryRaw<Array<{ statement_timeout: string }>>`show statement_timeout`);

      expect(rows[0].statement_timeout).toBe('30s');
    });

    /**
     * A setting that does not leak.
     *
     * The connection comes back to the pool with the transaction's
     * settings gone, so the next caller's transaction starts from a
     * clean session.
     */
    it('leaves the pooled connection as it found it', async () => {
      await withUser(db, userId, (tx) => tx.$queryRaw`show statement_timeout`);

      const rows = await db.$queryRaw<Array<{ statement_timeout: string }>>`show statement_timeout`;

      expect(rows[0].statement_timeout).not.toBe('30s');
    });

    /**
     * A statement that runs too long is stopped.
     *
     * The server's own timeout is what does it: the transaction's
     * timeout is checked between operations, so it cannot interrupt a
     * statement that is already running. The timeout used here is a
     * tenth of a second rather than the half a minute the application
     * sets, so that the test does not take half a minute.
     */
    it('stops a statement that runs past the timeout', async () => {
      const started = Date.now();

      await expect(
        withUser(db, userId, async (tx) => {
          await tx.$executeRaw`select set_config('statement_timeout', '200', true)`;

          return tx.$queryRaw`select pg_sleep(5)`;
        }),
      ).rejects.toThrow();

      expect(Date.now() - started).toBeLessThan(5_000);
    }, 20_000);
  });
});
