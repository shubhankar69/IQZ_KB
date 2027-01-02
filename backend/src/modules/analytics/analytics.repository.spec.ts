import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { PrismaClient } from '@prisma/client';
import { loadEnvFile } from '../../config/env';
import { fakeLogger } from '../../common/testing/log-doubles';
import {
  RecordingAdapterFactory,
  type RecordedStatement,
} from '../../common/testing/prisma-recorder';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { AnalyticsRepository, UNMET_DEMAND_EXAMPLES } from './analytics.repository';

/**
 * The unmet-demand dashboard, and the size of a row in it.
 *
 * The dashboard groups the searches that found nothing by the normalised
 * query, and it carries the distinct phrasings of each group with it.
 * The array was not bounded: the limit on the query bounds the number of
 * groups, and each group can hold a thousand spellings of the same
 * question, each of them up to five thousand characters. One group could
 * therefore be five megabytes of one row, in a dashboard that nobody
 * asked for that much of.
 *
 * The array is cut, and it is ordered inside the aggregate, because an
 * aggregate over an unordered set has an arbitrary order: the ten that
 * survive the cut would be ten different strings on the next call.
 *
 * The suite skips its database part when there is no database to talk
 * to, so a checkout without one still has a green test run.
 */

/**
 * A client over a driver adapter that records.
 *
 * The dashboard's query is raw SQL, so it is read the way it is written:
 * the statement the recorder was handed is the statement that runs.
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

  /** The values that statement was given. */
  const parametersAbout = (table: string): unknown[] => statementAbout(table).parameters;

  return { db, recorder, statementAbout, parametersAbout };
}

const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'curator@iqz.test',
  displayName: 'Curator',
  role: 'editor',
  clientIds: [],
};

/**
 * A reader who is not a curator.
 *
 * The scope clause is only written for these people: a curator sees
 * every article, so the clause would match every row and cost
 * something for no purpose.
 */
const developer: AuthenticatedUser = {
  id: 'u2',
  keycloakSub: 'sub-2',
  email: 'dev@iqz.test',
  displayName: 'Dev',
  role: 'developer',
  clientIds: ['c1'],
};

/**
 * The tag coverage.
 *
 * The count is of the articles the caller may see, and it is on the
 * same page as every other panel that counts something, so a panel
 * that measured the whole organisation while the rest of the page
 * measured the corpus in front of the reader would have been counting
 * a different population from the one the page described.
 */
describe('the statement behind the tag coverage', () => {
  it('counts the articles the reader may see', async () => {
    const { db, statementAbout } = recording();

    await new AnalyticsRepository(db).coverage(developer);

    const sql = statementAbout('article_tags').sql;

    // The articles are joined under the alias the scope clause names.
    expect(sql).toContain('LEFT JOIN articles a ON a.id = article_tags.article_id');
    expect(sql).toContain('"a"."created_by"');
    expect(sql).toContain('"a"."client_id"');
    expect(sql).toContain('"a"."status"');
  });

  /**
   * A tag whose articles are all out of the reader's reach is still a
   * tag of the taxonomy, and a thin tag is a gap whatever the reader
   * happens to be granted. So the tag is kept and the count is zero.
   */
  it('keeps a tag whose articles the reader may not see', async () => {
    const { db, statementAbout } = recording();

    await new AnalyticsRepository(db).coverage(developer);

    const sql = statementAbout('article_tags').sql;

    expect(sql).toContain('LEFT JOIN article_tags ON article_tags.tag_id = tags.id');
    expect(sql).toContain('FILTER (');
  });

  /**
   * A curator's reach is the whole corpus, so the clause is not
   * written for them at all.
   *
   * The clause names the client's column, and that column is in
   * nothing else in this statement, so its absence is the absence of
   * the scope.
   */
  it('counts everything for a curator', async () => {
    const { db, statementAbout } = recording();

    await new AnalyticsRepository(db).coverage(user);

    const sql = statementAbout('article_tags').sql;

    expect(sql).not.toContain('"a"."client_id"');
  });
});

describe('the statement behind the unmet demand', () => {
  it('cuts the list of example phrasings', async () => {
    const { db, statementAbout } = recording();

    await new AnalyticsRepository(db).unmetDemand(user, 3);

    const sql = statementAbout('search_queries').sql;

    expect(sql).toContain(
      'array_agg(DISTINCT search_queries.raw_query ORDER BY search_queries.raw_query)',
    );
    expect(sql).toMatch(/\[1:\$1\]/);
  });

  it('says how many phrasings it keeps', async () => {
    const { db, statementAbout, parametersAbout } = recording();

    // The limit of three is not the cap of ten, so the ten in the
    // parameters can only be the cap.
    await new AnalyticsRepository(db).unmetDemand(user, 3);

    expect(parametersAbout('search_queries')).toContain(UNMET_DEMAND_EXAMPLES);
  });

  /**
   * The count is of the searches that found nothing, and of nothing
   * else: a search that found something is not a gap, and a search that
   * was deleted is not a search.
   */
  it('counts only the searches that found nothing', async () => {
    const { db, statementAbout } = recording();

    await new AnalyticsRepository(db).unmetDemand(user, 3);

    const sql = statementAbout('search_queries').sql;

    expect(sql).toContain('count(search_queries.id)::int AS search_count');
    expect(sql).toContain('search_queries.result_count = 0');
    expect(sql).toContain('search_queries.deleted_at IS NULL');
  });
});

loadEnvFile();

const appUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(appUrl && migrationUrl);

/**
 * How many spellings of the same question the group carries.
 *
 * More than the dashboard keeps, so the cut has something to cut.
 */
const SPELLINGS = 25;

/**
 * The phrasings, one per search.
 */
function spellings(): string[] {
  return Array.from({ length: SPELLINGS }, (_, index) => `a cap test phrasing ${index}`);
}

describe.skipIf(!hasDatabase)('the unmet demand against a real database', () => {
  let admin: Client;
  let db: PrismaClient;
  let repository: AnalyticsRepository;
  let reader: AuthenticatedUser;
  let normalized: string;

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    const users = await admin.query(
      'select id, email from users where deleted_at is null order by created_at limit 1',
    );

    reader = {
      id: users.rows[0].id,
      keycloakSub: 'test',
      email: users.rows[0].email ?? 'test@iqz.test',
      displayName: 'Test',
      role: 'developer',
      clientIds: [],
    };

    const { createApplicationClient } = await import('../../db/prisma');
    const { loadConfig } = await import('../../config/configuration');
    const { client } = createApplicationClient(loadConfig(), fakeLogger());

    db = client;
    repository = new AnalyticsRepository(db);

    /**
     * A group with more spellings of one question than the dashboard
     * keeps.
     *
     * The rows are written by the owner of the schema, because the
     * application role may only write a search for the caller, and the
     * reader below is that caller.
     */
    normalized = `a cap test ${Date.now()}`;

    for (const phrasing of spellings()) {
      await admin.query(
        `insert into search_queries
           (raw_query, normalized_query, query_kind, filters, result_count, created_by)
         values ($1, $2, 'text', '{}'::jsonb, 0, $3)`,
        [phrasing, normalized, reader.id],
      );
    }
  });

  afterAll(async () => {
    if (normalized) {
      await admin.query('delete from search_queries where normalized_query = $1', [normalized]);
    }

    await db.$disconnect();
    await admin.end();
  });

  it('keeps no more than the cap of example phrasings', async () => {
    const rows = await repository.unmetDemand(reader, 100);
    const group = rows.find((row) => row.normalized_query === normalized);

    expect(group).toBeDefined();
    expect(group!.example_raw_queries).not.toBeNull();
    expect(group!.example_raw_queries!.length).toBeLessThanOrEqual(UNMET_DEMAND_EXAMPLES);
  });

  it('keeps the same phrasings every time it is read', async () => {
    const first = await repository.unmetDemand(reader, 100);
    const second = await repository.unmetDemand(reader, 100);

    const one = first.find((row) => row.normalized_query === normalized);
    const two = second.find((row) => row.normalized_query === normalized);

    expect(one!.example_raw_queries).toEqual(two!.example_raw_queries);
  });

  it('keeps the phrasings in the order the aggregate was ordered in', async () => {
    const rows = await repository.unmetDemand(reader, 100);
    const group = rows.find((row) => row.normalized_query === normalized);

    // The ten that survive the cut are the ten that come first in the
    // order inside the aggregate. An aggregate over an unordered set has
    // an arbitrary order, and the same gap would look different every
    // time it was looked at.
    const expected = spellings().sort().slice(0, UNMET_DEMAND_EXAMPLES);

    expect(group!.example_raw_queries).toEqual(expected);
  });

  it('counts every search in the group, whether it shows them or not', async () => {
    const rows = await repository.unmetDemand(reader, 100);
    const group = rows.find((row) => row.normalized_query === normalized);

    expect(Number(group!.search_count)).toBe(SPELLINGS);
  });
});

/**
 * The tag coverage against a real database.
 *
 * The statement carries the read rules, so the count is a property of
 * the corpus as well as of the query: a reader who may see three
 * hundred articles cannot be shown a tag with six hundred under it.
 */
describe.skipIf(!hasDatabase)('the tag coverage against a real database', () => {
  let admin: Client;
  let db: PrismaClient;
  let repository: AnalyticsRepository;
  let curator: AuthenticatedUser;
  let reader: AuthenticatedUser;

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    const users = await admin.query(
      `select id, email, role from users
        where deleted_at is null and role in ('admin', 'developer')
        order by role desc, created_at asc`,
    );

    const administrator = users.rows.find((row) => row.role === 'admin');
    const developer = users.rows.find((row) => row.role === 'developer');

    curator = {
      id: administrator.id,
      keycloakSub: 'test',
      email: administrator.email,
      displayName: 'Curator',
      role: 'admin',
      clientIds: [],
    };

    /**
     * A developer with no grants at all.
     *
     * They see their own articles and the ones that belong to nobody,
     * which is the smallest reach a reader can have and the clearest
     * case of a count that must be smaller than a curator's.
     */
    reader = {
      id: developer.id,
      keycloakSub: 'test',
      email: developer.email,
      displayName: 'Reader',
      role: 'developer',
      clientIds: [],
    };

    const { createApplicationClient } = await import('../../db/prisma');
    const { loadConfig } = await import('../../config/configuration');
    const { client } = createApplicationClient(loadConfig(), fakeLogger());

    db = client;
    repository = new AnalyticsRepository(db);
  });

  afterAll(async () => {
    await db.$disconnect();
    await admin.end();
  });

  it('counts fewer articles for a reader than for a curator', async () => {
    const total = (rows: Array<{ article_count: string | number | bigint | null }>) =>
      rows.reduce((sum, row) => sum + Number(row.article_count), 0);

    const forCurator = await repository.coverage(curator);
    const forReader = await repository.coverage(reader);

    expect(total(forReader)).toBeLessThan(total(forCurator));
  });

  it('never counts more for a reader than for a curator', async () => {
    const forCurator = await repository.coverage(curator);
    const forReader = await repository.coverage(reader);

    const bySlug = new Map(forCurator.map((row) => [row.slug, Number(row.article_count)]));

    for (const row of forReader) {
      expect(Number(row.article_count)).toBeLessThanOrEqual(bySlug.get(row.slug) ?? 0);
    }
  });

  it('keeps a tag of the taxonomy even when the reader may not reach it', async () => {
    const forReader = await repository.coverage(reader);
    const forCurator = await repository.coverage(curator);

    expect(forReader.length).toBe(forCurator.length);
  });
});
