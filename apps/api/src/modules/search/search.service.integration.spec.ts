import { fakeLogger, fakeMetrics } from '../../common/testing/log-doubles';
import { beforeAll, describe, expect, it } from 'vitest';
import { Client, Pool } from 'pg';
import { Kysely, PostgresDialect } from 'kysely';
import { loadEnvFile } from '../../config/env';
import type { Database } from '../../db/types';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticleTagRepository } from '../tags/article-tag.repository';
import { TagRepository } from '../tags/tag.repository';
import { TagsService } from '../tags/tags.service';
import { SearchAnalyticsRepository } from './search-analytics.repository';
import { SearchLoggerService } from './search-logger.service';
import { SearchService } from './search.service';

/**
 * The search service against a real database.
 *
 * The search is one statement now, and every row of it comes back as
 * JSON rather than as a column, so the mapping from what the database
 * said to what the API answers is new code and it is the code that the
 * reader sees. This runs it end to end.
 *
 * The suite skips itself when there is no database to talk to.
 */

loadEnvFile();

const appUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(appUrl && migrationUrl);

describe.skipIf(!hasDatabase)('the search service against a database', () => {
  let db: Kysely<Database>;
  let admin: Client;
  let user: AuthenticatedUser;

  beforeAll(async () => {
    db = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: new Pool({ connectionString: appUrl }) }),
    });

    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    const admins = await admin.query(
      "select id, email from users where role = 'admin' and deleted_at is null limit 1",
    );

    user = {
      id: admins.rows[0].id,
      keycloakSub: 'test',
      email: admins.rows[0].email ?? 'admin@iqz.test',
      displayName: 'Admin',
      role: 'admin',
      clientIds: [],
    };
  });

  it('answers a search with the shape the API promises', async () => {
    const tags = new TagsService(new TagRepository(db), new ArticleTagRepository(db));
    const logger = new SearchLoggerService(new SearchAnalyticsRepository(db), fakeLogger(), fakeMetrics());
    const service = new SearchService(db, tags, logger);

    const response = await service.search(user, {
      query: 'connection',
      filters: {},
      page: 1,
    });

    // The search matched something, so the answer says so.
    expect(response.total).toBeGreaterThan(0);
    expect(response.results.length).toBeGreaterThan(0);
    expect(response.results.length).toBeLessThanOrEqual(20);

    for (const result of response.results) {
      expect(result.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(result.title.length).toBeGreaterThan(0);
      expect(result.classification).toBeTruthy();
      expect(result.status).toBeTruthy();
      expect(Array.isArray(result.tags)).toBe(true);
      expect(typeof result.workedCount).toBe('number');
      expect(typeof result.totalCount).toBe('number');
      expect(typeof result.excerptRestricted).toBe('boolean');
      expect(result.myOutcome === null || typeof result.myOutcome === 'string').toBe(true);

      /**
       * The timestamps came back as JSON rather than as columns, so the
       * shape of the date is worth checking: a date the caller cannot
       * parse is a date the caller cannot show.
       */
      expect(new Date(result.updatedAt).toISOString()).toBe(result.updatedAt);
      if (result.publishedAt) {
        expect(new Date(result.publishedAt).toISOString()).toBe(result.publishedAt);
      }
    }

    /**
     * The excerpt is highlighted text in pieces, so that the client can
     * mark the matched words without being told how to. It is null for a
     * result whose classification hides the text.
     */
    const shown = response.results.find((result) => !result.excerptRestricted);
    expect(shown?.headline).toBeTruthy();
    expect(Array.isArray(shown?.headline)).toBe(true);

    // The facets are counts over the same set the results listed.
    for (const facet of response.facets.tags) {
      expect(typeof facet.slug).toBe('string');
      expect(typeof facet.displayName).toBe('string');
      expect(facet.count).toBeGreaterThan(0);
    }
    for (const facet of response.facets.clients) {
      expect(facet.count).toBeGreaterThan(0);
    }
    for (const facet of response.facets.projects) {
      expect(facet.count).toBeGreaterThan(0);
    }
  });

  it('answers a search with a filter and no text', async () => {
    const tags = new TagsService(new TagRepository(db), new ArticleTagRepository(db));
    const logger = new SearchLoggerService(new SearchAnalyticsRepository(db), fakeLogger(), fakeMetrics());
    const service = new SearchService(db, tags, logger);

    const clients = await admin.query('select id from clients where deleted_at is null limit 1');
    const clientId = clients.rows[0]?.id as string;

    const response = await service.search(user, {
      query: '',
      filters: { clientId },
      page: 1,
    });

    // The filter does the narrowing, so there is something to show even
    // though nothing was typed.
    expect(response.total).toBeGreaterThan(0);
    expect(response.results.length).toBeGreaterThan(0);
    expect(response.results.every((result) => result.clientId === clientId)).toBe(true);
  });

  it('answers a search narrowed to the outdated articles, with no text', async () => {
    const tags = new TagsService(new TagRepository(db), new ArticleTagRepository(db));
    const logger = new SearchLoggerService(new SearchAnalyticsRepository(db), fakeLogger(), fakeMetrics());
    const service = new SearchService(db, tags, logger);

    const response = await service.search(user, {
      query: '',
      filters: { status: 'outdated' },
      page: 1,
    });

    // Choosing "Outdated only" with nothing typed lists the outdated
    // articles, and nothing else.
    expect(response.total).toBeGreaterThan(0);
    expect(response.results.length).toBeGreaterThan(0);
    expect(response.results.every((result) => result.status === 'outdated')).toBe(true);
  });

  it('reports the total for a page past the end', async () => {
    const tags = new TagsService(new TagRepository(db), new ArticleTagRepository(db));
    const logger = new SearchLoggerService(new SearchAnalyticsRepository(db), fakeLogger(), fakeMetrics());
    const service = new SearchService(db, tags, logger);

    const response = await service.search(user, {
      query: 'connection',
      filters: {},
      page: 5000,
    });

    // The page is empty and the search still says what it found.
    expect(response.results).toHaveLength(0);
    expect(response.total).toBeGreaterThan(0);
  });
});
