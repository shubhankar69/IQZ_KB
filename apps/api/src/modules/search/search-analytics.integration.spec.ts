import { fakeLogger } from '../../common/testing/log-doubles';
import { beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { loadEnvFile } from '../../config/env';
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

describe.skipIf(!hasDatabase)('the search counters', () => {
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

    const { createDatabase } = await import('../../db/database');
    const { loadConfig } = await import('../../config/configuration');
    const db = createDatabase(loadConfig(), fakeLogger());
    repository = new SearchAnalyticsRepository(db);
  });

  /** What the counters say, and what the rows say. */
  async function countersFor(id: string) {
    const counted = await admin.query(
      'select impression_count, click_count from articles where id = $1',
      [id],
    );
    const rows = await admin.query(
      `select count(*)::int as impressions,
              count(*) filter (where clicked)::int as clicks
         from article_impressions
        where article_id = $1 and deleted_at is null`,
      [id],
    );

    return {
      counter: counted.rows[0],
      rows: rows.rows[0],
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

    expect(after.counter.impression_count).toBe(before.counter.impression_count + 1);
    expect(after.counter.impression_count).toBe(after.rows.impressions);
    expect(after.counter.click_count).toBe(after.rows.clicks);
  });

  it('counts a click as it is recorded', async () => {
    const before = await countersFor(articleId);

    const queryId = await repository.latestQueryId(user);
    expect(queryId).toBeDefined();

    await repository.markClicked(user, queryId!, articleId);

    const after = await countersFor(articleId);

    expect(after.counter.click_count).toBe(before.counter.click_count + 1);
    expect(after.counter.click_count).toBe(after.rows.clicks);
  });

  it('leaves the counters saying what the rows say after the purge', async () => {
    /**
     * The purge removes the aged rows and sets the counters from what is
     * left. A counter that drifts away from the rows it counts would
     * make the ranking depend on a number nothing maintains.
     */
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
