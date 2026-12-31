import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { Client, Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnvFile } from '../../config/env';
import { withUtcTimeZone } from '../../db/prisma';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { SearchAnalyticsRepository } from './search-analytics.repository';

/**
 * The search counters against a real database.
 *
 * The popularity term in the ranking reads two counters on the article
 * row. They are moved by a trigger, because a viewer may search and may
 * not change an article, and a count is not a change to the article.
 *
 * A counter that disagrees with the rows it counts is worse than no
 * counter at all: the ranking would be built on a number that nothing
 * maintains. So the tests below check the two against each other, and
 * check that the purge, which removes the rows, leaves the counters
 * saying the same thing.
 *
 * The suite skips itself when there is no database to talk to.
 */

loadEnvFile();

const appUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(appUrl && migrationUrl);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The window the sweep is run with.
 *
 * It is wide enough that no row is removed: what is under test is the
 * counters, not the deletion, and the deletion would take the
 * development data with it.
 */
const PURGE_WINDOW_DAYS = 3650;

describe.skipIf(!hasDatabase)('the search counters', () => {
  let db: PrismaClient;
  let pool: Pool;
  let admin: Client;
  let repository: SearchAnalyticsRepository;
  let user: AuthenticatedUser;
  let articleId: string;

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    const users = await admin.query(
      "select id, email from users where deleted_at is null order by created_at limit 1",
    );
    const articles = await admin.query(
      'select id from articles where deleted_at is null order by id limit 1',
    );

    user = {
      id: users.rows[0].id,
      keycloakSub: 'test',
      email: users.rows[0].email ?? 'test@iqz.test',
      displayName: 'Test',
      role: 'developer',
      clientIds: [],
    };
    articleId = articles.rows[0].id;

    /**
     * The application client.
     *
     * The counters are moved by a trigger and the rows are written under
     * the row level security policies, so the writes have to run on the
     * application role for the test to be about the same thing the
     * application does.
     */
    pool = new Pool({ connectionString: withUtcTimeZone(appUrl!) });
    db = new PrismaClient({ adapter: new PrismaPg(pool) });
    repository = new SearchAnalyticsRepository(db);

    /**
     * The counters start by agreeing with the rows.
     *
     * The sweep is what makes them agree, and a seeded database is not
     * guaranteed to have had one. So it is run here, with a window wide
     * enough that it removes nothing: the test is about the counters
     * saying what the rows say, and it cannot say that about a state it
     * has not put right first.
     */
    await purge();
  });

  afterAll(async () => {
    await db.$disconnect();
    await pool.end();
    await admin.end();
  });

  /**
   * The sweep, run by hand.
   *
   * It is the same function the hourly sweep calls, and it is the only
   * thing in the system that sets the counters from the rows, so it is
   * what the last test is about.
   */
  async function purge(): Promise<void> {
    await admin.query('select app_purge_search_analytics($1::int)', [PURGE_WINDOW_DAYS]);
  }

  /**
   * What the counters say, and what the rows say.
   *
   * Both are read in one statement, so they are read at one moment. Two
   * statements could be separated by a search that was recorded in
   * between, and the two answers would then be about different points
   * in time.
   */
  async function countersFor(id: string) {
    const counted = await admin.query(
      `select
         a.impression_count,
         a.click_count,
         (select count(*)::int from article_impressions i
           where i.article_id = a.id and i.deleted_at is null) as impressions,
         (select count(*)::int from article_impressions i
           where i.article_id = a.id and i.deleted_at is null and i.clicked) as clicks
       from articles a
      where a.id = $1`,
      [id],
    );

    const row = counted.rows[0];

    return {
      counter: { impression_count: row.impression_count, click_count: row.click_count },
      rows: { impressions: row.impressions, clicks: row.clicks },
    };
  }

  it('counts an impression as it is recorded', async () => {
    const before = await countersFor(articleId);

    await repository.recordSearch(user, {
      rawQuery: 'a counter test',
      normalizedQuery: 'a counter test',
      kind: 'text',
      filters: {},
      resultCount: 1,
      impressions: [{ articleId, position: 1 }],
    });

    const after = await countersFor(articleId);

    // A row was written, so there is one more impression than there was.
    expect(after.rows.impressions).toBeGreaterThan(before.rows.impressions);

    // The counter moved by as much as the rows moved, which is what the
    // trigger is for: the counter follows the rows.
    expect(after.counter.impression_count - before.counter.impression_count).toBe(
      after.rows.impressions - before.rows.impressions,
    );

    // And the counter says what the rows say.
    expect(after.counter.impression_count).toBe(after.rows.impressions);
    expect(after.counter.click_count).toBe(after.rows.clicks);
  });

  it('counts a click as it is recorded', async () => {
    /**
     * The search is this test's own, and it is found by its marker.
     *
     * A click is attached to a search, so the search it is attached to
     * has to be one this test made. Finding it by a marker rather than
     * by "the newest one" is what makes that true when another test
     * records a search at the same time.
     */
    const marker = `a counter test ${Date.now()}`;

    await repository.recordSearch(user, {
      rawQuery: marker,
      normalizedQuery: marker,
      kind: 'text',
      filters: {},
      resultCount: 1,
      impressions: [{ articleId, position: 1 }],
    });

    const before = await countersFor(articleId);

    const mine = await admin.query(
      'select id from search_queries where raw_query = $1 order by created_at desc limit 1',
      [marker],
    );
    const queryId = mine.rows[0].id as string;

    // The repository finds the newest search of this user on its own.
    expect(await repository.latestQueryId(user)).toBeDefined();

    await repository.markClicked(user, queryId, articleId);

    const after = await countersFor(articleId);

    // A row was clicked, so there is one more click than there was.
    expect(after.rows.clicks).toBeGreaterThan(before.rows.clicks);

    // And the counter says what the rows say.
    expect(after.counter.click_count).toBe(after.rows.clicks);
  });

  it('leaves the counters saying what the rows say after the purge', async () => {
    /**
     * The purge removes the aged rows and sets the counters from what is
     * left. A counter that drifts away from the rows it counts would
     * make the ranking depend on a number nothing maintains.
     *
     * The drift is made first, on purpose. A counter that is already
     * right proves nothing about the purge, because a purge that did
     * nothing at all would leave it right as well.
     */
    await admin.query(
      'update articles set impression_count = impression_count + 100, click_count = click_count + 100 where id = $1',
      [articleId],
    );

    await purge();

    const drifted = await admin.query(`
      SELECT count(*)::int AS drifted
        FROM (
          SELECT a.id
            FROM articles a
            LEFT JOIN (
              SELECT article_id,
                     count(*) AS impressions,
                     count(*) FILTER (WHERE clicked) AS clicks
                FROM article_impressions
               WHERE deleted_at IS NULL
               GROUP BY article_id
            ) i ON i.article_id = a.id
           WHERE a.impression_count <> COALESCE(i.impressions, 0)
              OR a.click_count <> COALESCE(i.clicks, 0)
        ) x
    `);

    expect(drifted.rows[0].drifted).toBe(0);
  });

  it('keeps the article id it was given', () => {
    // A guard on the fixture itself: the tests above are meaningless if
    // the article is not a real one.
    expect(articleId).toMatch(UUID);
  });
});
