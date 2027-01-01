import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { loadEnvFile } from '../../config/env';
import { toPositional } from '../../common/testing/positional-sql';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { searchQuery } from './search-query';
import type { ClassifiedQuery } from './search.types';

/**
 * Every combination of the filters, against a real database.
 *
 * A filter is a condition on the matched set, and the conditions are
 * written one after another in one statement. Five conditions written one
 * after another are five chances for one of them to be written in the
 * wrong place, and the wrong place is not a type error: it is a search
 * that answers with the wrong articles, which looks exactly like a search
 * that found nothing.
 *
 * So every combination is run here, and each one is checked against an
 * answer worked out separately: a plain query over the articles table
 * that says which articles the filters select. The two are written
 * differently and on purpose. The search builds its set from a `tsvector`
 * match, a ranking and five conditions; the expectation is a column
 * equality and an `EXISTS`. If they agree on every combination, then
 * neither of them is a coincidence.
 *
 * The combinations are the cross product of the five filters, so there
 * are hundreds of them and every one of them is checked: a client with a
 * project that belongs to another client, an outdated article with a
 * confidential classification, a tag with a classification, and so on.
 *
 * The suite skips itself when there is no database to talk to, so a
 * checkout without one still has a green test run.
 */

loadEnvFile();

const appUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(appUrl && migrationUrl);

/**
 * The ids of the fixtures.
 *
 * Fixed uuids, so the same fixtures are the same rows on every run and a
 * failure can be read against them.
 */
const READER_ID = 'a1100000-0000-4000-8000-000000000001';
const AUTHOR_ID = 'a1100000-0000-4000-8000-000000000002';
const CLIENT_ONE = 'a1100000-0000-4000-8000-000000000011';
const CLIENT_TWO = 'a1100000-0000-4000-8000-000000000012';
const PROJECT_ONE = 'a1100000-0000-4000-8000-000000000021';
const PROJECT_TWO = 'a1100000-0000-4000-8000-000000000022';
const TAG_ONE = 'a1100000-0000-4000-8000-000000000031';
const TAG_TWO = 'a1100000-0000-4000-8000-000000000032';

const TAG_SLUGS: Record<string, string> = {
  [TAG_ONE]: 'matrix-tag-one',
  [TAG_TWO]: 'matrix-tag-two',
};

/**
 * The reader.
 *
 * A developer, holding the two fixture clients and nothing else. The
 * reader is not a curator, so the secret articles are the ones they may
 * discover: their own, and nobody else's.
 */
const READER = {
  id: READER_ID,
  role: 'developer',
  clientIds: [CLIENT_ONE, CLIENT_TWO],
} as unknown as AuthenticatedUser;

/**
 * A curator, who holds the whole knowledge base.
 */
const CURATOR = {
  id: AUTHOR_ID,
  role: 'editor',
  clientIds: [],
} as unknown as AuthenticatedUser;

interface Fixture {
  id: string;
  slug: string;
  client: string | null;
  project: string | null;
  status: string;
  classification: string;
  tags: string[];
  /** The author. The reader writes one of the secret articles. */
  author: string;
}

/**
 * The fixtures.
 *
 * Twelve articles, chosen so that every filter value has something to
 * select and something to leave out:
 *
 *   - two clients, each with a project of its own
 *   - two statuses a search reads (published, outdated) and two it does
 *     not (draft, archived)
 *   - all four classifications
 *   - two tags, on some articles and not on others
 *   - one article that belongs to no client, which is everybody's
 *   - one secret article written by the reader, so the reader discovers
 *     their own and not the other one
 */
const FIXTURES: Fixture[] = [
  { id: 'a1100000-0000-4000-8000-000000000101', slug: 'matrix-01', client: CLIENT_ONE, project: PROJECT_ONE, status: 'published', classification: 'general_knowledge', tags: [TAG_ONE], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000102', slug: 'matrix-02', client: CLIENT_ONE, project: PROJECT_ONE, status: 'published', classification: 'client_internal', tags: [TAG_ONE, TAG_TWO], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000103', slug: 'matrix-03', client: CLIENT_ONE, project: PROJECT_ONE, status: 'outdated', classification: 'client_confidential', tags: [TAG_TWO], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000104', slug: 'matrix-04', client: CLIENT_ONE, project: null, status: 'published', classification: 'secret', tags: [], author: READER_ID },
  { id: 'a1100000-0000-4000-8000-000000000105', slug: 'matrix-05', client: CLIENT_TWO, project: PROJECT_TWO, status: 'published', classification: 'general_knowledge', tags: [TAG_TWO], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000106', slug: 'matrix-06', client: CLIENT_TWO, project: PROJECT_TWO, status: 'outdated', classification: 'client_internal', tags: [], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000107', slug: 'matrix-07', client: CLIENT_TWO, project: null, status: 'published', classification: 'client_confidential', tags: [TAG_ONE], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000108', slug: 'matrix-08', client: null, project: null, status: 'published', classification: 'general_knowledge', tags: [TAG_ONE], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000109', slug: 'matrix-09', client: CLIENT_ONE, project: PROJECT_ONE, status: 'draft', classification: 'general_knowledge', tags: [TAG_ONE], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000110', slug: 'matrix-10', client: CLIENT_ONE, project: PROJECT_ONE, status: 'published', classification: 'general_knowledge', tags: [], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000111', slug: 'matrix-11', client: CLIENT_TWO, project: PROJECT_TWO, status: 'published', classification: 'secret', tags: [TAG_ONE, TAG_TWO], author: AUTHOR_ID },
  { id: 'a1100000-0000-4000-8000-000000000112', slug: 'matrix-12', client: CLIENT_ONE, project: PROJECT_ONE, status: 'archived', classification: 'client_internal', tags: [TAG_ONE], author: AUTHOR_ID },
];

/**
 * The search, with no text in it.
 *
 * The filters do the narrowing, which is what the filter panel does
 * before anything has been typed. It is also what makes the expectation
 * possible: with no text, the article only has to be visible and to
 * satisfy the filters, and "visible and satisfying the filters" is a
 * question a plain query can answer.
 */
const NO_TEXT: ClassifiedQuery = {
  kind: 'text',
  raw: '',
  terms: '',
  fragment: '',
  fingerprint: null,
  normalized: '',
  exceptionClass: null,
};

const weights = {
  textRank: 0.45,
  fingerprintExact: 0.25,
  verificationRate: 0.15,
  recency: 0.1,
  popularity: 0.05,
};

const penalties = { outdated: 0.5 };

/**
 * The filters, in the shape the search takes them.
 */
interface Filters {
  clientId?: string;
  projectId?: string;
  status?: string;
  classification?: string;
  tags?: string[];
}

/**
 * Every value each filter can take.
 *
 * The cross product of these five lists is what the suite runs. Every
 * value is a real one: a client of the reader's, a project of one of
 * those clients, a status a search reads, a classification, and a set of
 * tags.
 */
const DIMENSIONS: Array<[keyof Filters, Array<string | string[] | undefined>]> = [
  ['clientId', [undefined, CLIENT_ONE, CLIENT_TWO]],
  ['projectId', [undefined, PROJECT_ONE, PROJECT_TWO]],
  ['status', [undefined, 'published', 'outdated']],
  [
    'classification',
    [undefined, 'general_knowledge', 'client_internal', 'client_confidential', 'secret'],
  ],
  [
    'tags',
    [
      undefined,
      [TAG_SLUGS[TAG_ONE]],
      [TAG_SLUGS[TAG_TWO]],
      [TAG_SLUGS[TAG_ONE], TAG_SLUGS[TAG_TWO]],
    ],
  ],
];

/**
 * Every combination with the five filters.
 *
 * The one combination that is left out is the one with no filter at all:
 * a search with no text and no filter answers nothing, deliberately,
 * because it would otherwise be a browse of every article in the
 * knowledge base. That case has a test of its own.
 */
function combinations(): Filters[] {
  const built: Filters[] = [];

  const walk = (depth: number, chosen: Filters) => {
    if (depth === DIMENSIONS.length) {
      built.push(chosen);
      return;
    }

    const [dimension] = DIMENSIONS[depth];

    for (const value of DIMENSIONS[depth][1]) {
      walk(depth + 1, { ...chosen, [dimension]: value } as Filters);
    }
  };

  walk(0, {});

  return built.filter(
    (filters) =>
      filters.clientId !== undefined ||
      filters.projectId !== undefined ||
      filters.status !== undefined ||
      filters.classification !== undefined ||
      (filters.tags?.length ?? 0) > 0,
  );
}

describe.skipIf(!hasDatabase)('every combination of the filters', () => {
  let db: Client;

  /**
   * The fixtures.
   *
   * The corpus is not touched: the fixtures are added, the reader is
   * given the two fixture clients, and the transaction is rolled back at
   * the end of the suite. The articles that were already in the database
   * are still there, and the reader cannot see them, because the reader
   * holds two clients of its own and a cross-client article is the only
   * other thing a developer sees.
   */
  beforeAll(async () => {
    db = new Client({ connectionString: migrationUrl });
    await db.connect();

    await db.query('BEGIN');

    await db.query(
      `insert into users (id, keycloak_sub, email, display_name, role)
       values ($1, 'matrix-reader', 'matrix-reader@iqz.test', 'Matrix Reader', 'developer'),
              ($2, 'matrix-author', 'matrix-author@iqz.test', 'Matrix Author', 'editor')`,
      [READER_ID, AUTHOR_ID],
    );

    await db.query(
      `insert into clients (id, slug, name, description)
       values ($1, 'matrix-client-one', 'Matrix Client One', ''),
              ($2, 'matrix-client-two', 'Matrix Client Two', '')`,
      [CLIENT_ONE, CLIENT_TWO],
    );

    await db.query(
      `insert into projects (id, client_id, slug, name)
       values ($1, $2, 'matrix-project-one', 'Matrix Project One'),
              ($3, $4, 'matrix-project-two', 'Matrix Project Two')`,
      [PROJECT_ONE, CLIENT_ONE, PROJECT_TWO, CLIENT_TWO],
    );

    await db.query(
      `insert into user_client_access (user_id, client_id)
       values ($1, $2), ($1, $3)`,
      [READER_ID, CLIENT_ONE, CLIENT_TWO],
    );

    await db.query(
      `insert into tags (id, slug, display_name, kind)
       values ($1, $2, 'Matrix Tag One', 'technology'),
              ($3, $4, 'Matrix Tag Two', 'technology')`,
      [TAG_ONE, TAG_SLUGS[TAG_ONE], TAG_TWO, TAG_SLUGS[TAG_TWO]],
    );

    for (const fixture of FIXTURES) {
      await db.query(
        `insert into articles
           (id, slug, title, symptom, classification, client_id, project_id, status, created_by, published_at)
         values ($1, $2, $3, 'A fixture symptom', $4, $5, $6, $7, $8, now())`,
        [
          fixture.id,
          fixture.slug,
          fixture.slug,
          fixture.classification,
          fixture.client,
          fixture.project,
          fixture.status,
          fixture.author,
        ],
      );

      for (const tagId of fixture.tags) {
        await db.query(
          `insert into article_tags (article_id, tag_id) values ($1, $2)`,
          [fixture.id, tagId],
        );
      }
    }
  });

  afterAll(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  /**
   * The ids of the articles a filter selects.
   *
   * The expectation, worked out by a plain query: the articles the
   * reader may see, in circulation, and matching the filters.
   *
   * The scope is the same rule the application applies, written out here
   * from the rule rather than from the code: a reader sees their own
   * articles, and the published and outdated articles of the clients they
   * have been granted, and the articles that belong to nobody. A curator
   * sees everything.
   */
  async function expected(reader: AuthenticatedUser, filters: Filters): Promise<string[]> {
    const values: unknown[] = [];
    const conditions: string[] = [
      'a.deleted_at is null',
      `a.status in ('published', 'outdated')`,
    ];

    const granted = reader.clientIds ?? [];
    const isCurator = reader.role === 'admin' || reader.role === 'editor';

    if (!isCurator) {
      values.push(reader.id);
      const readerIndex = values.length;

      values.push(granted);
      const grantedIndex = values.length;

      conditions.push(
        `(a.created_by = $${readerIndex}::uuid or (
            a.status in ('published', 'outdated') and (
              (a.client_id is null and a.project_id is null)
              or a.client_id = any($${grantedIndex}::uuid[])
              or a.project_id in (select p.id from projects p where p.client_id = any($${grantedIndex}::uuid[]))
            )
          ))`,
      );
      conditions.push(
        `(a.classification <> 'secret' or a.created_by = $${readerIndex}::uuid)`,
      );
    }

    if (filters.clientId) {
      values.push(filters.clientId);
      conditions.push(`a.client_id = $${values.length}::uuid`);
    }

    if (filters.projectId) {
      values.push(filters.projectId);
      conditions.push(`a.project_id = $${values.length}::uuid`);
    }

    if (filters.status) {
      values.push(filters.status);
      conditions.push(`a.status = $${values.length}::article_status`);
    }

    if (filters.classification) {
      values.push(filters.classification);
      conditions.push(`a.classification = $${values.length}::data_classification`);
    }

    if ((filters.tags?.length ?? 0) > 0) {
      values.push(filters.tags);
      conditions.push(
        `exists (
           select 1 from article_tags at
           where at.article_id = a.id
             and at.deleted_at is null
             and at.tag_id = any(
               select t.id from tags t where t.slug = any($${values.length}::text[])
             )
         )`,
      );
    }

    const rows = await db.query(
      `select a.id::text as id from articles a where ${conditions.join(' and ')} order by a.id`,
      values,
    );

    return rows.rows.map((row) => row.id as string);
  }

  /**
   * The search's answer for a set of filters.
   */
  async function answered(
    reader: AuthenticatedUser,
    filters: Filters,
    limit = 1000,
    offset = 0,
  ): Promise<{ ids: string[]; total: number; facets: Record<string, Array<{ payload: { ref: string; hits: number } }>> }> {
    const tagIds =
      (filters.tags?.length ?? 0) > 0
        ? (
            await db.query('select id from tags where slug = any($1::text[])', [filters.tags])
          ).rows.map((row) => row.id as string)
        : [];

    const query = searchQuery(
      NO_TEXT,
      reader,
      filters as never,
      tagIds,
      limit,
      offset,
      weights,
      penalties,
      548,
      5,
    );

    const { text, parameters } = toPositional(query);
    const rows = await db.query(text, parameters as unknown[]);

    const ids = rows.rows
      .filter((row) => row.kind === 'result')
      .map((row) => row.payload.id as string);

    const total = Number(
      rows.rows.find((row) => row.kind === 'total')?.payload.total ?? 0,
    );

    return {
      ids,
      total,
      facets: {
        tags: rows.rows.filter((row) => row.kind === 'tag'),
        clients: rows.rows.filter((row) => row.kind === 'client'),
        projects: rows.rows.filter((row) => row.kind === 'project'),
      },
    };
  }

  it('answers every combination with the articles the filters select', async () => {
    const all = combinations();
    const failures: string[] = [];

    for (const filters of all) {
      const expectedIds = (await expected(READER, filters)).sort();
      const answer = await answered(READER, filters);

      if (answer.total !== expectedIds.length || answer.ids.length !== expectedIds.length) {
        failures.push(
          `${JSON.stringify(filters)}: expected ${expectedIds.length}, answered ${answer.total}`,
        );
        continue;
      }

      /**
       * The set, not the count.
       *
       * The count says how many articles came back. It does not say they
       * are the right ones: a filter that was dropped returns the right
       * number of articles for a different question, and only the ids
       * say which question was answered.
       */
      const answeredIds = [...answer.ids].sort();

      if (answeredIds.join(',') !== expectedIds.join(',')) {
        failures.push(
          `${JSON.stringify(filters)}: answered [${answeredIds.join(', ')}], expected [${expectedIds.join(', ')}]`,
        );
      }
    }

    expect(failures).toEqual([]);
    expect(all.length).toBeGreaterThan(500);
  }, 600_000);

  it('counts the facets over the same set as the results', async () => {
    const failures: string[] = [];

    for (const filters of combinations()) {
      const answer = await answered(READER, filters);

      /**
       * A facet that counted a different set from the results listed
       * would be a lie told to the reader, so every facet count is
       * checked against the results it is a facet of.
       */
      for (const facet of answer.facets.clients) {
        if (facet.payload.hits > answer.total) {
          failures.push(
            `${JSON.stringify(filters)}: the client facet counts ${facet.payload.hits} of ${answer.total}`,
          );
        }
      }

      for (const facet of answer.facets.tags) {
        if (facet.payload.hits > answer.total) {
          failures.push(
            `${JSON.stringify(filters)}: the tag facet counts ${facet.payload.hits} of ${answer.total}`,
          );
        }
      }

      /**
       * The facets name the articles that were returned.
       *
       * A client facet that named a client with no articles in the
       * results is counting something else.
       */
      const ids = new Set(answer.ids);

      for (const facet of answer.facets.clients) {
        const inResults = (
          await db.query('select count(*)::int as n from articles where id = any($1::uuid[]) and client_id = $2::uuid', [
            [...ids],
            facet.payload.ref,
          ])
        ).rows[0].n;

        if (inResults !== facet.payload.hits) {
          failures.push(
            `${JSON.stringify(filters)}: the client facet ${facet.payload.ref} counts ${facet.payload.hits}, and ${inResults} of the results are in it`,
          );
        }
      }
    }

    expect(failures).toEqual([]);
  }, 600_000);

  it('pages through a filtered set without repeating or dropping an article', async () => {
    const filters: Filters = {
      clientId: CLIENT_ONE,
      classification: 'client_internal',
      tags: [TAG_SLUGS[TAG_ONE]],
    };

    const whole = await answered(READER, filters, 1000);

    const first = await answered(READER, filters, 2, 0);
    const second = await answered(READER, filters, 2, 2);
    const third = await answered(READER, filters, 2, 4);

    const paged = [...first.ids, ...second.ids, ...third.ids];

    expect(new Set(paged).size).toBe(paged.length);
    expect([...paged].sort()).toEqual([...whole.ids].sort());
    expect(whole.total).toBe(whole.ids.length);
  }, 60_000);

  it('answers the secret classification for a curator', async () => {
    const filters: Filters = { classification: 'secret' };

    const expectedIds = (await expected(CURATOR, filters)).sort();
    const answer = await answered(CURATOR, filters);

    expect(answer.total).toBe(expectedIds.length);
    expect([...answer.ids].sort()).toEqual(expectedIds);
  }, 60_000);

  it('keeps the secret articles out of a reader who is not a curator', async () => {
    const answer = await answered(READER, { classification: 'secret' });

    // The reader's own secret article is in it, and nobody else's.
    expect(answer.total).toBe(1);
  }, 60_000);

  it('answers nothing for a tag that resolves to nothing', async () => {
    const answer = await answered(READER, { tags: ['matrix-tag-that-does-not-exist'] });

    // A filter that was asked for and matched nothing has to come back
    // empty, rather than dropping the filter and answering with the
    // whole corpus.
    expect(answer.total).toBe(0);
    expect(answer.ids).toEqual([]);
  }, 60_000);

  it('answers nothing when there is no text and no filter', async () => {
    const answer = await answered(READER, {});

    expect(answer.total).toBe(0);
  }, 60_000);
});
