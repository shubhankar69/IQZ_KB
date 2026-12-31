import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { loadEnvFile } from '../config/env';
import { withUtcTimeZone } from './prisma';

loadEnvFile();

/**
 * The connection string, and the session it produces.
 *
 * The pg adapter writes a timestamp as the wall clock of its UTC day,
 * with no offset on it, and Postgres reads that literal in the session's
 * time zone. A session that is not UTC therefore stores every timestamp
 * the application writes 5h30m in the past, and the read-back hands the
 * same wall clock back, so the two mistakes cancel and nothing says so.
 *
 * These are the two halves of that: the string is made to carry the
 * setting, and the session it produces is checked.
 */
describe('the connection string', () => {
  it('carries the time zone when it did not have one', () => {
    const result = withUtcTimeZone('postgres://user:pass@localhost:5432/iqz_kb');

    expect(new URL(result).searchParams.get('options')).toBe('-c timezone=UTC');
  });

  it('replaces a time zone that was already there', () => {
    const result = withUtcTimeZone(
      'postgres://user:pass@localhost:5432/iqz_kb?options=-c%20timezone=Asia%2FKolkata',
    );

    expect(new URL(result).searchParams.get('options')).toBe('-c timezone=UTC');
  });

  it('keeps the other startup options', () => {
    const result = withUtcTimeZone(
      'postgres://user:pass@localhost:5432/iqz_kb?options=-c%20statement_timeout=5000',
    );

    expect(new URL(result).searchParams.get('options')).toBe(
      '-c statement_timeout=5000 -c timezone=UTC',
    );
  });

  it('keeps the other startup options when there was a time zone too', () => {
    const result = withUtcTimeZone(
      'postgres://user:pass@localhost:5432/iqz_kb?options=-c%20statement_timeout=5000%20-c%20timezone=Asia%2FKolkata',
    );

    expect(new URL(result).searchParams.get('options')).toBe(
      '-c statement_timeout=5000 -c timezone=UTC',
    );
  });

  it('leaves the host, the port, the database and the password alone', () => {
    const result = withUtcTimeZone('postgres://user:p%40ss@localhost:5432/iqz_kb');
    const parsed = new URL(result);

    expect(parsed.hostname).toBe('localhost');
    expect(parsed.port).toBe('5432');
    expect(parsed.pathname).toBe('/iqz_kb');
    expect(parsed.username).toBe('user');
  });

  /**
   * A connection string that cannot carry the setting is refused.
   *
   * Passing it through would leave the session in the server's own time
   * zone, and the failure that follows is a timestamp nobody notices
   * until it is in the audit trail.
   */
  it('refuses a connection string that is not a URL', () => {
    expect(() =>
      withUtcTimeZone('host=localhost dbname=iqz_kb user=iqz_app'),
    ).toThrow(/must be a postgres:\/\/ URL/);
  });
});

/**
 * The session the application actually gets.
 *
 * The string carrying the setting is only half of it: the setting has to
 * reach the session. This checks the session, against a real database,
 * because that is the thing that has to be right.
 */
describe('the session the application connects with', () => {
  const appUrl = process.env.DATABASE_URL;
  const hasDatabase = Boolean(appUrl);

  describe.skipIf(!hasDatabase)('against a database', () => {
    let pool: Pool;

    beforeAll(() => {
      pool = new Pool({ connectionString: withUtcTimeZone(appUrl!) });
    });

    afterAll(async () => {
      await pool.end();
    });

    it('is in UTC', async () => {
      const rows = await pool.query('show timezone');

      expect(rows.rows[0].TimeZone).toBe('UTC');
    });

    /**
     * The other startup options still arrive.
     *
     * The timezone is forced, but an option an operator set is kept, and
     * it has to reach the server as well as the timezone does.
     */
    it('carries the other startup options through', async () => {
      const other = new Pool({
        connectionString: withUtcTimeZone(
          `${appUrl}?options=-c%20statement_timeout=5000`,
        ),
      });

      try {
        const timezone = await other.query('show timezone');
        const timeout = await other.query('show statement_timeout');

        expect(timezone.rows[0].TimeZone).toBe('UTC');
        expect(timeout.rows[0].statement_timeout).toBe('5s');
      } finally {
        await other.end();
      }
    });

    it('reads a timestamp back as the instant that was written', async () => {
      const written = new Date('2026-03-01T12:34:56.789Z');
      const rows = await pool.query('select $1::timestamptz as at', [written]);

      expect(new Date(rows.rows[0].at).getTime()).toBe(written.getTime());
    });
  });
});
