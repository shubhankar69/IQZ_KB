import { describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import {
  RecordingAdapterFactory,
  type RecordedStatement,
} from '../../common/testing/prisma-recorder';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { DashboardRepository } from './dashboard.repository';

/**
 * The dashboard's queries.
 *
 * They are raw SQL, so they are read the way they are written: the
 * statement the recorder was handed is the statement that runs. What
 * matters in every one of them is the scope it carries, because a
 * dashboard that counts what a reader may not read is a dashboard that
 * lies about the knowledge base.
 */

/**
 * A client over a driver adapter that records.
 */
function recording() {
  const recorder = new RecordingAdapterFactory();
  const db = new PrismaClient({ adapter: recorder });

  /** The statement that mentions the table, and not the session setup. */
  const statementAbout = (table: string): RecordedStatement => {
    const found = recorder.matching(table).filter((sql) => !sql.sql.includes('set_config'));

    expect(found.length).toBeGreaterThan(0);

    return found[found.length - 1]!;
  };

  return { db, recorder, statementAbout };
}

const admin: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'admin@iqz.test',
  displayName: 'Admin',
  role: 'admin',
  clientIds: [],
};

const developer: AuthenticatedUser = {
  id: 'u2',
  keycloakSub: 'sub-2',
  email: 'dev@iqz.test',
  displayName: 'Dev',
  role: 'developer',
  clientIds: ['c1'],
};

const from = new Date('2026-12-01T00:00:00Z');

describe('the summary statement', () => {
  it('counts the articles that are in circulation', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).summary(admin, from);

    const sql = statementAbout('articles').sql;

    expect(sql).toContain("status = 'published'::article_status");
    expect(sql).toContain("status = 'outdated'::article_status");
  });

  it('counts the articles nobody has verified', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).summary(admin, from);

    const sql = statementAbout('articles').sql;

    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('FROM verifications v');
  });

  /**
   * The scope is in the query, not in a policy. A connection that
   * bypasses the policies would otherwise hand a signed-in developer
   * the counts of articles they may not read.
   */
  it('carries the article scope in the query', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).summary(developer, from);

    const sql = statementAbout('articles').sql;

    expect(sql).toContain('"a"."created_by"');
    expect(sql).toContain('app_shared_article_ids()');
  });

  /**
   * A developer sees their own searches and nobody else's.
   */
  it('scopes the searches to the caller', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).summary(developer, from);

    const sql = statementAbout('search_queries').sql;

    expect(sql).toContain('"q"."created_by"');
  });

  it('counts the searches that found nothing separately', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).summary(admin, from);

    const sql = statementAbout('search_queries').sql;

    expect(sql).toContain('q.result_count = 0');
  });
});

describe('the series statement', () => {
  it('groups by the bucket the caller asked for', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).timeseries(admin, from, 'month');

    expect(statementAbout('articles').sql).toContain('date_trunc(');
  });

  it('carries all five measures', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).timeseries(admin, from, 'day');

    const sql = statementAbout('articles').sql;

    expect(sql).toContain("'articlesCreated'::text");
    expect(sql).toContain("'articlesPublished'::text");
    expect(sql).toContain("'searches'::text");
    expect(sql).toContain("'zeroResultSearches'::text");
    expect(sql).toContain("'views'::text");
  });

  it('counts the views of the articles the caller may read', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).timeseries(developer, from, 'day');

    const sql = statementAbout('article_views').sql;

    expect(sql).toContain('EXISTS');
  });
});

describe('the contributors statement', () => {
  /**
   * A draft is nobody's published article, and an article that was
   * published and then marked as out of date still counts: the person
   * who published it put it into circulation.
   */
  it('counts the published articles and not the drafts', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).contributors(admin, from, 'day');

    const sql = statementAbout('articles').sql;

    expect(sql).toContain('a.published_at >= ');
    expect(sql).toContain('GROUP BY 1, 2, 3');
  });

  it('takes the name from the person, not from the article', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).contributors(admin, from, 'day');

    const sql = statementAbout('articles').sql;

    expect(sql).toContain('JOIN users u ON u.id = a.published_by');
    expect(sql).toContain('u.display_name');
  });

  /**
   * The window is the caller's, and the buckets are cut the way the
   * caller asked for them to be cut.
   */
  it('groups by the bucket the caller asked for', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).contributors(admin, from, 'month');

    expect(statementAbout('articles').sql).toContain('date_trunc(');
  });

  /**
   * The counts are of the articles the caller may read, so the scope
   * is in the statement.
   */
  it('carries the article scope in the query', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).contributors(developer, from, 'day');

    expect(statementAbout('articles').sql).toContain('"a"."created_by"');
  });
});

describe('the readership statement', () => {
  it('lists the articles read inside the window, most read first', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).readership(admin, from, 10);

    const sql = statementAbout('articles').sql;

    expect(sql).toContain('ORDER BY reads.views DESC');
  });

  /**
   * The reads are counted from the recorded views inside the window,
   * not from the counter the article carries: the counter is the
   * reads of the article's whole life.
   */
  it('counts the reads inside the window', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).readership(admin, from, 10);

    const sql = statementAbout('articles').sql;

    expect(sql).toContain('FROM article_views');
    expect(sql).toContain('created_at >=');
  });

  it('carries the share of verdicts that said the fix worked', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).readership(admin, from, 10);

    expect(statementAbout('articles').sql).toContain("v.outcome = 'worked'::verification_outcome");
  });
});

describe('the article health statement', () => {
  it('asks for the three lists in one statement', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).articleHealth(admin, from, 10);

    const sql = statementAbout('articles').sql;

    expect(sql).toContain("'outdated'::text");
    expect(sql).toContain("'stale'::text");
    expect(sql).toContain("'neverVerified'::text");
  });

  /**
   * A limit on a union caps the union, not each list of it. The rows
   * are numbered inside each list and the cap is applied to that
   * number, so one list cannot take the room of the other two.
   */
  it('caps each list rather than the three of them together', async () => {
    const { db, statementAbout } = recording();

    await new DashboardRepository(db).articleHealth(admin, from, 10);

    const sql = statementAbout('articles').sql;

    expect(sql).toContain('row_number() OVER');
    expect(sql).toContain('ranked.rn <= ');
  });
});
