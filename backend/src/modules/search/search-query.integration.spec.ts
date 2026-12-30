import { beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from 'kysely';
import { loadEnvFile } from '../../config/env';
import type { Database } from '../../db/types';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { searchQuery } from './search-query';
import type { ClassifiedQuery } from './search.types';

/**
 * The search against a real database.
 *
 * The unit tests read the SQL. This one runs it, because the thing that
 * matters about a search is not what it says but what it costs, and the
 * cost is decided by the plan.
 *
 * The finding this fixes was that the popularity count was a sequential
 * scan of the impression table for every article that matched, so the
 * cost of one search was:
 *
 *     (articles that matched) x (rows in article_impressions)
 *
 * which is a cost that grows with the number of searches that have ever
 * been run, paid for by everybody, arranged by the lowest-privileged
 * role. The index is what makes it a cost that does not grow that way,
 * and a plan is the only place that can be seen.
 *
 * The suite skips itself when there is no database to talk to, so a
 * checkout without one still has a green test run.
 */

/**
 * The connection details come from the repository's `.env`, which is where
 * the API finds them too.
 */
loadEnvFile();

const appUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(appUrl && migrationUrl);

/**
 * A Kysely instance that compiles the query without a database. The
 * statement is run through `pg` directly.
 */
const compiler = new Kysely<Database>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (instance) => new PostgresIntrospector(instance),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
});

/** The developer doing the search. */
const READER = '22222222-2222-2222-2222-222222222222';

/**
 * The reader, as the search sees them.
 *
 * The search needs the reader's role as well as their id, because the
 * role decides whether the secret articles are in scope for the search.
 */
function reader(id: string) {
  return { id, role: 'admin' } as unknown as AuthenticatedUser;
}

const weights = {
  textRank: 0.45,
  fingerprintExact: 0.25,
  verificationRate: 0.15,
  recency: 0.1,
  popularity: 0.05,
};

const penalties = { outdated: 0.5 };

/**
 * A query that matches a real set of articles.
 *
 * The assertions below are about what the database does with the query,
 * so the query has to match something: a plan for an empty result says
 * nothing about the cost of a search that found something.
 */
const classified: ClassifiedQuery = {
  kind: 'text',
  raw: 'connection',
  terms: 'connection',
  fragment: 'connection',
  fingerprint: null,
  normalized: 'connection',
  exceptionClass: null,
};

/**
 * The old shape, kept here to be compared against.
 *
 * The search used to be four statements that each built the same matched
 * set. They have to agree with the new single statement on what matched,
 * or the facets would be counting a different set from the one the
 * results listed.
 *
 * The reader this is compared for is an administrator, and the secret
 * scope does not apply to an administrator: they discover every secret
 * article. So the matched set here holds all of them, and it has to hold
 * all of them for the two shapes to agree.
 */
const MATCHED_CTE = `
  WITH p AS (
    SELECT
      websearch_to_tsquery('english', $1) AS tsq_prose,
      websearch_to_tsquery('simple',  $1) AS tsq_code,
      $2::text AS fp,
      $3::text AS frag
  ),
  matched AS (
    SELECT
      a.id, a.slug, a.title, a.symptom, a.classification, a.status,
      a.client_id, a.project_id, a.version_scope, a.published_at, a.updated_at,
      ts_rank_cd(a.prose_tsv, p.tsq_prose) AS text_rank,
      (p.fp IS NOT NULL AND a.error_fingerprint = p.fp) AS fp_exact,
      COALESCE(v.worked, 0) AS v_worked,
      COALESCE(v.total, 0) AS v_total,
      COALESCE(pop.impressions, 0) AS p_impressions,
      COALESCE(pop.clicks, 0) AS p_clicks
    FROM articles a
    CROSS JOIN p
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE outcome = 'worked') AS worked, count(*) AS total
      FROM verifications WHERE article_id = a.id AND deleted_at IS NULL
    ) v ON true
    LEFT JOIN LATERAL (
      SELECT count(*) AS impressions, count(*) FILTER (WHERE clicked) AS clicks
      FROM article_impressions ai WHERE ai.article_id = a.id
    ) pop ON true
    WHERE a.status IN ('published', 'outdated')
      AND a.deleted_at IS NULL
      AND (
        a.prose_tsv @@ p.tsq_prose
        OR a.code_tsv @@ p.tsq_code
        OR ($2::text IS NOT NULL AND a.error_fingerprint = $2::text)
        OR a.error_signature % $3::text
        OR a.title % $3::text
      )
  )
`;

const OLD_RESULT = `${MATCHED_CTE}
  SELECT id FROM matched
  LEFT JOIN LATERAL (
    SELECT mv.outcome FROM verifications mv
    WHERE mv.article_id = matched.id AND mv.created_by = $4::uuid AND mv.deleted_at IS NULL
    LIMIT 1
  ) my_verdict ON true
  ORDER BY
    (
        0.45::numeric * text_rank
      + 0.25::numeric * (CASE WHEN fp_exact THEN 1 ELSE 0 END)
      + 0.15::numeric * (CASE WHEN v_total > 0 THEN (v_worked::float / v_total) ELSE 0.5 END)
      + 0.1::numeric * (exp(-ln(2) * extract(epoch FROM (now() - updated_at)) / 47347200::numeric))
      + 0.05::numeric * (CASE WHEN p_impressions >= 5 THEN p_clicks::float / p_impressions ELSE 0 END)
    ) * (CASE WHEN status = 'outdated' THEN 0.5::numeric ELSE 1 END) DESC,
    updated_at DESC
  LIMIT 20 OFFSET 0
`;

const OLD_TOTAL = `${MATCHED_CTE} SELECT count(*)::int AS total FROM matched`;

const OLD_TAG_FACET = `${MATCHED_CTE}
  SELECT t.slug AS ref, count(*)::int AS hits
  FROM matched m
  JOIN article_tags at ON at.article_id = m.id
  JOIN tags t ON t.id = at.tag_id
  GROUP BY t.slug, t.display_name
  ORDER BY count(*)::int DESC, t.display_name
  LIMIT 40
`;

describe.skipIf(!hasDatabase)('the search against a database', () => {
  let admin: Client;
  let readerId: string;

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    /**
     * The search runs as a user, because that is how it runs in
     * production: the row level security policies decide what it may
     * read, and an administrator reads everything.
     */
    const admins = await admin.query(
      "select id from users where role = 'admin' and deleted_at is null limit 1",
    );
    readerId = admins.rows[0]?.id ?? READER;
  });

  it('does not read the impression table at all', async () => {
    const query = searchQuery(
      classified,
      reader(readerId),
      {},
      [],
      20,
      0,
      weights,
      penalties,
      548,
      5,
    );

    const { sql: text, parameters } = query.compile(compiler);
    const plan = await admin.query(`EXPLAIN (ANALYZE, BUFFERS) ${text}`, parameters as unknown[]);
    const rendered = plan.rows.map((row) => row['QUERY PLAN']).join('\n');

    /**
     * The popularity counts are on the article row, so the search never
     * touches the impression table.
     *
     * It used to count them, with a lateral join for every article that
     * matched, and that was the expensive part of the query: the
     * impression table has one row per article per search, so the count
     * grew with the number of searches that had ever been run, and every
     * row it visited was subject to the row level security policy, which
     * asks whether the article is visible. So the count was paid for
     * once per impression row, and the number of impression rows is
     * written by whoever searches most.
     */
    expect(rendered).not.toContain('article_impressions');
  });

  it('evaluates the matched set once', async () => {
    const query = searchQuery(
      classified,
      reader(readerId),
      {},
      [],
      20,
      0,
      weights,
      penalties,
      548,
      5,
    );

    const { sql: text, parameters } = query.compile(compiler);
    const plan = await admin.query(`EXPLAIN (ANALYZE, BUFFERS) ${text}`, parameters as unknown[]);
    const rendered = plan.rows.map((row) => row['QUERY PLAN']).join('\n');

    // The set is read five times, so it is computed once and read five
    // times. Without the materialisation it would be computed five times.
    expect(rendered).toContain('CTE Scan on matched');
  });

  it('answers the same as the four statements it replaced', async () => {
    const terms = classified.terms;
    const fragment = classified.fragment;

    const query = searchQuery(
      classified,
      reader(readerId),
      {},
      [],
      20,
      0,
      weights,
      penalties,
      548,
      5,
    );
    const { sql: text, parameters } = query.compile(compiler);

    /**
     * Both sets of statements run in one transaction, at the
     * strictest isolation there is.
     *
     * The ranking has a recency term, and the recency term is measured
     * from `now()`, which is the time the transaction began. Two
     * transactions would have two different times, and two scores that
     * differ in the ninth decimal place, and an order that differs in
     * the twentieth place.
     *
     * The isolation matters for the same reason. Under the default
     * `read committed`, every statement in a transaction sees the
     * newest committed data, so a search that another test was writing
     * at the time would be counted in one of the two statements and not
     * the other, and the two popularity counts would differ. A
     * repeatable-read transaction sees one snapshot for all of its
     * statements, so the two answers are comparable.
     */
    await admin.query('BEGIN');
    await admin.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');

    try {
      const oldResult = await admin.query(OLD_RESULT, [terms, null, fragment, readerId]);
      const oldTotal = await admin.query(OLD_TOTAL, [terms, null, fragment]);
      const oldTags = await admin.query(OLD_TAG_FACET, [terms, null, fragment]);

      const rows = (await admin.query(text, parameters as unknown[])).rows as Array<{
        kind: string;
        payload: Record<string, unknown>;
      }>;

      const newResult = rows.filter((row) => row.kind === 'result').map((row) => row.payload);
      const newTags = rows.filter((row) => row.kind === 'tag').map((row) => row.payload);
      const newTotal = rows.find((row) => row.kind === 'total');

      // The query has to match something, or the comparison below is
      // between two empty lists and proves nothing.
      expect(Number(oldTotal.rows[0]?.total)).toBeGreaterThan(0);

      // The same articles, in the same order.
      expect(newResult.map((row) => row.id)).toEqual(oldResult.rows.map((row) => row.id));

      // The same total.
      expect(Number(newTotal?.payload.total)).toBe(Number(oldTotal.rows[0]?.total));

      // The same facet counts.
      expect(newTags.map((row) => [row.ref, Number(row.hits)])).toEqual(
        oldTags.rows.map((row) => [row.ref, Number(row.hits)]),
      );
    } finally {
      await admin.query('ROLLBACK');
    }
  });

  it('reports the total even when the page is past the end', async () => {
    const query = searchQuery(
      classified,
      reader(readerId),
      {},
      [],
      20,
      10_000_000,
      weights,
      penalties,
      548,
      5,
    );

    const { sql: text, parameters } = query.compile(compiler);
    const rows = (await admin.query(text, parameters as unknown[])).rows as Array<{
      kind: string;
      payload: Record<string, unknown>;
    }>;

    expect(rows.filter((row) => row.kind === 'result')).toHaveLength(0);

    // A search that matched something must say that it matched
    // something, or the dashboard records a gap that does not exist.
    const total = Number(rows.find((row) => row.kind === 'total')?.payload.total ?? 0);
    expect(total).toBeGreaterThan(0);
  });
});
