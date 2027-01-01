import { Prisma } from '@prisma/client';
import { SEARCH_DEFAULTS, type SearchFilters } from '../../shared';
import { HIGHLIGHT_END, HIGHLIGHT_OPTIONS, HIGHLIGHT_START } from './excerpt';
import { articleScopeSql, clientScopeSql, projectScopeSql } from '../../db/visibility';
import { seesEverySecret, secretScopeSql } from '../articles/secret-visibility';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import type { ClassifiedQuery } from './search.types';

/**
 * The SQL behind a search.
 *
 * One statement answers everything a search needs: the ranked results, the
 * three facet counts, and the total. That is a deliberate change from the
 * four statements this used to be, and the reason is cost.
 *
 * The result query and the three facet queries all have to agree on what
 * matched: a facet that counted a different set than the results listed
 * would be a lie told to the user. So they all read the same `matched`
 * set. When they were four statements they were four evaluations of that
 * set, and a search that matched a quarter of the corpus paid for the
 * match four times over. One statement, one `matched` set, evaluated
 * once.
 *
 * Keeping the SQL in one module rather than in the service also means the
 * shape of a search can be read without reading the orchestration around
 * it.
 */

/**
 * The parameters of a search.
 *
 * The prose and code queries use different dictionaries: `english` stems
 * the prose so "connection" and "connect" match, while `simple` leaves the
 * code alone so `NullPointerException` survives intact.
 */
function paramsCte(classified: ClassifiedQuery): Prisma.Sql {
  return Prisma.sql`
    p AS (
      SELECT
        websearch_to_tsquery('english', ${classified.terms}) AS tsq_prose,
        websearch_to_tsquery('simple',  ${classified.terms}) AS tsq_code,
        ${classified.fingerprint}::text AS fp,
        ${classified.fragment}::text AS frag
    )
  `;
}

/**
 * The set of articles that matched.
 *
 * Four retrieval paths are merged here:
 *
 *   1. Exact error fingerprint: the same bug, verbatim. Highest precision.
 *   2. Full-text against the prose vector.
 *   3. Full-text against the code vector, using the `simple` dictionary so
 *      identifiers match exactly.
 *   4. Trigram similarity against the stored error signature, for typos and
 *      partial error strings.
 *
 * The verification counts come from here too, and they leave out the rows
 * that have been soft-deleted. A deleted verdict is not a verdict: without
 * the filter the success rate on a result card, and the ranking term
 * built on it, would count rows that the article page and the
 * verification repository both ignore, so the same fix would show one
 * number in a list and another when it was opened.
 *
 * The popularity counts are read from the article row rather than counted
 * from the impression table. They used to be counted, with a lateral join
 * per matched article, and that was the most expensive part of the query
 * by a long way: the impression table has one row per article per search,
 * so the count grew with the number of searches that had ever been run,
 * and every row it visited was subject to the row level security policy,
 * which asks whether the article is visible. So the count was paid for
 * once per impression row, and the number of impression rows is written
 * by whoever searches most.
 *
 * The count is now a fact about the article, kept on the article, the
 * same way the number of views is.
 *
 * The set is `MATERIALIZED`. It is read five times in one statement, so
 * Postgres computes it once and reads the result five times, which is the
 * whole point. Without the word Postgres would be free to inline the
 * expression into each of the five readers and compute it five times,
 * which is what it used to do.
 */
function matchedCte(
  classified: ClassifiedQuery,
  reader: AuthenticatedUser,
  filters: SearchFilters,
  tagIds: string[],
): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];

  if (filters.clientId) {
    conditions.push(Prisma.sql`a.client_id = ${filters.clientId}::uuid`);
  }

  if (filters.projectId) {
    conditions.push(Prisma.sql`a.project_id = ${filters.projectId}::uuid`);
  }

  /**
   * The status filter.
   *
   * A search reads published and outdated articles, and an outdated one
   * is demoted rather than hidden, so a reader who wants to see what has
   * gone stale has no way to ask for it. This narrows the set to one
   * status, which is also what makes "outdated only" a filter that works
   * before anything has been typed.
   */
  if (filters.status) {
    conditions.push(Prisma.sql`a.status = ${filters.status}::article_status`);
  }

  /**
   * The classification filter.
   *
   * It narrows the set to the articles handled the one way the reader
   * asked for: the general ones, the client internal ones, the client
   * confidential ones, or the secret ones.
   *
   * The secret ones are a filter for a curator and for nobody else. The
   * controller refuses that value to everybody else before it gets here,
   * and the rule that keeps the secret articles out of an ordinary
   * reader's results is applied below whatever the filter says.
   */
  if (filters.classification) {
    conditions.push(
      Prisma.sql`a.classification = ${filters.classification}::data_classification`,
    );
  }

  /**
   * The tag filter.
   *
   * A filter that was asked for is a filter, whether or not it resolves.
   * The slugs the caller sent are in `filters.tags`; the ids they
   * resolved to are in `tagIds`. The two are not the same thing: a slug
   * that names no tag resolves to nothing, and a filter that was asked
   * for and matched nothing has to come back empty.
   *
   * Skipping the condition instead would drop the filter and return the
   * whole corpus for a query the reader had narrowed, which is the worst
   * answer the search can give. It happened whenever the slug named a tag
   * that had been deleted: the facet panel still listed it, the chip
   * still looked active, and the server applied nothing.
   */
  const tagsRequested = (filters.tags?.length ?? 0) > 0;

  if (tagsRequested) {
    conditions.push(
      tagIds.length > 0
        ? Prisma.sql`EXISTS (
            SELECT 1 FROM article_tags at
            WHERE at.article_id = a.id
              AND at.deleted_at IS NULL
              AND at.tag_id IN (${Prisma.join(tagIds.map((id) => Prisma.sql`${id}::uuid`))})
          )`
        : Prisma.raw('false'),
    );
  }

  /**
   * Secret articles, and who may discover them.
   *
   * A secret article is not in a result list for everybody. A curator
   * finds every one of them, because a curator holds the whole knowledge
   * base and a secret article they cannot find is one nobody has looked
   * at. The author finds their own, because they know it is there.
   *
   * Everybody else does not find one at all. A secret article is still
   * reachable by its id or its slug, so a curator can hand one over as a
   * link, but it does not turn up in a search: a secret article a reader
   * can find by looking is a secret article that leaks to whoever is
   * looking over their shoulder.
   *
   * The body of a secret article is withheld from whoever finds it, so
   * finding one is not reading one. The excerpt is redacted in the
   * result as well, which is what the result mapping does with it.
   */
  if (!seesEverySecret(reader)) {
    conditions.push(secretScopeSql(reader, 'a'));
  }

  /**
   * The articles this reader may see.
   *
   * The rule is applied to the matched set, and the matched set is what
   * the results, the three facets and the total are all read from. So
   * applying it here is what makes them agree: a search that matched a
   * quarter of the corpus is a quarter of the corpus this reader may
   * see, and the facets count the same rows the results list.
   */
  conditions.push(articleScopeSql(reader, 'a'));

  const filterSql =
    conditions.length > 0
      ? Prisma.sql`AND ${Prisma.join(conditions, ' AND ')}`
      : Prisma.empty;

  /**
   * The text match.
   *
   * With text, the article has to match the query by one of the four
   * retrieval paths.
   *
   * Without text (an empty query with a client, tag or status filter)
   * the article only has to be *visible*, and the filter does the
   * narrowing. That is what makes the filter panel work before anything
   * has been typed: choosing a client lists that client's articles,
   * rather than matching nothing.
   *
   * An empty query with no filter at all matches nothing, deliberately:
   * that would be a browse of every article in the knowledge base, and
   * the page shows a "start with what you know" list instead.
   */
  const hasText = classified.terms.trim().length > 0;
  const hasFilter =
    Boolean(
      filters.clientId ||
        filters.projectId ||
        filters.status ||
        filters.classification,
    ) || tagsRequested;

  /**
   * The trigram arm is written as the `%` operator rather than as
   * `similarity(...) > floor`.
   *
   * The two say the same thing: `%` is defined as "the similarity is
   * above the session's `pg_trgm.similarity_threshold`", and the search
   * sets that threshold to the floor it wants. What differs is what the
   * planner can do with it.
   *
   * A function call cannot be served by an index, so `similarity(...) >`
   * in a disjunction makes the whole disjunction something the planner
   * has to evaluate row by row, and the article table is read in full
   * whatever the query was. The `%` operator can be served by the trigram
   * index, so all four arms of the disjunction become index conditions
   * and the planner can answer the query with a bitmap of the rows that
   * matched instead of a walk of the table that did not.
   *
   * On the development database the table is small enough that the
   * planner still prefers the scan, and the difference is not visible
   * there. It is visible on a corpus where the scan is the expensive
   * answer, and it is the difference between a search that costs what
   * the results cost and one that costs what the corpus costs.
   */
  const matchSql = hasText
    ? Prisma.sql`(
          a.prose_tsv @@ p.tsq_prose
          OR a.code_tsv @@ p.tsq_code
          OR (p.fp IS NOT NULL AND a.error_fingerprint = p.fp)
          OR a.error_signature % p.frag
          OR a.title % p.frag
        )`
    : hasFilter
      ? Prisma.sql`TRUE`
      : Prisma.sql`FALSE`;

  return Prisma.sql`
    matched AS MATERIALIZED (
      SELECT
        a.id, a.slug, a.title, a.symptom, a.classification, a.status,
        a.client_id, a.project_id, a.version_scope, a.published_at, a.updated_at,
        ts_rank_cd(a.prose_tsv, p.tsq_prose) AS text_rank,
        (p.fp IS NOT NULL AND a.error_fingerprint = p.fp) AS fp_exact,
        COALESCE(v.worked, 0) AS v_worked,
        COALESCE(v.total, 0) AS v_total,
        a.impression_count AS p_impressions,
        a.click_count AS p_clicks
      FROM articles a
      CROSS JOIN p
      LEFT JOIN LATERAL (
        SELECT
          count(*) FILTER (WHERE outcome = 'worked')::int AS worked,
          count(*)::int AS total
        FROM verifications
        WHERE article_id = a.id
          AND deleted_at IS NULL
      ) v ON true
      WHERE a.status IN ('published', 'outdated')
        AND a.deleted_at IS NULL
        AND ${matchSql}
        ${filterSql}
    )
  `;
}

/**
 * The score of a matched article.
 *
 * The weights live in the shared package rather than in this SQL, so they
 * can be tuned against real queries without a migration.
 *
 * Two of the terms are worth reading closely.
 *
 * The recency term is `exp(-ln2 * t / H)`. A half-life is the time at
 * which the factor is one half, and that is what the `ln2` buys: at
 * `t = H` the exponent is `-ln2` and the factor is 0.5. Without it the
 * decay runs at `exp(-1)` over the half-life, so the effective half-life
 * is shorter than the one that is configured.
 *
 * The popularity term is the share of impressions that were clicked, not
 * the count of them. A count is unbounded, so an article that has been
 * shown a thousand times would eventually outweigh every other term, and
 * the terms are not on the same scale, because `ts_rank_cd` returns a
 * small number in practice. Dividing by the number of impressions bounds
 * the term by one; the floor keeps an article with one impression from
 * being scored as though it were universally clicked.
 *
 * Both numbers are counters on the article row, so this term costs two
 * integers rather than a count over a table that grows with every search
 * anybody makes.
 */
function scoreExpression(
  weights: {
    textRank: number;
    fingerprintExact: number;
    verificationRate: number;
    recency: number;
    popularity: number;
  },
  penalties: { outdated: number },
  halfLifeDays: number,
  popularityMinImpressions: number,
): Prisma.Sql {
  return Prisma.sql`
    (
        ${weights.textRank}::numeric * text_rank
      + ${weights.fingerprintExact}::numeric * (CASE WHEN fp_exact THEN 1 ELSE 0 END)
      + ${weights.verificationRate}::numeric * (
          CASE WHEN v_total > 0 THEN (v_worked::float / v_total) ELSE 0.5 END
        )
      + ${weights.recency}::numeric * (
          exp(
            -ln(2) * extract(epoch FROM (now() - updated_at))
            / ${halfLifeDays * 86_400}::numeric
          )
        )
      + ${weights.popularity}::numeric * (
          CASE
            WHEN p_impressions >= ${popularityMinImpressions}
              THEN p_clicks::float / p_impressions
            ELSE 0
          END
        )
    ) * (CASE WHEN status = 'outdated' THEN ${penalties.outdated}::numeric ELSE 1 END)
  `;
}

/**
 * The facet counts, over exactly the set that matched.
 *
 * One expression per dimension, because each needs a different join: tags
 * are counted through the article_tags link, clients and projects through
 * their own names.
 *
 * Each carries its own ordering and its own limit, and each says where it
 * is in that ordering with `ord`, because a union does not promise to
 * keep the order of its branches. The ordering of a branch belongs to
 * the branch, so the branch states it and the union sorts on it.
 */
function facetCtes(reader: AuthenticatedUser): Prisma.Sql {
  return Prisma.sql`
    tag_facets AS (
      SELECT
        t.slug AS ref,
        t.display_name AS name,
        count(*)::int AS hits,
        row_number() OVER (ORDER BY count(*)::int DESC, t.display_name) AS ord
      FROM matched m
      JOIN article_tags at ON at.article_id = m.id AND at.deleted_at IS NULL
      JOIN tags t ON t.id = at.tag_id AND t.deleted_at IS NULL
      GROUP BY t.slug, t.display_name
      ORDER BY count(*)::int DESC, t.display_name
      LIMIT 40
    ),
    client_facets AS (
      SELECT
        c.id::text AS ref,
        c.name AS name,
        count(DISTINCT m.id)::int AS hits,
        row_number() OVER (ORDER BY count(DISTINCT m.id)::int DESC) AS ord
      FROM matched m
      JOIN clients c ON c.id = m.client_id
      WHERE ${clientScopeSql(reader, 'c')}
      GROUP BY c.id, c.name
      ORDER BY count(DISTINCT m.id)::int DESC
      LIMIT 20
    ),
    project_facets AS (
      SELECT
        p.id::text AS ref,
        p.name AS name,
        count(DISTINCT m.id)::int AS hits,
        row_number() OVER (ORDER BY count(DISTINCT m.id)::int DESC) AS ord
      FROM matched m
      JOIN projects p ON p.id = m.project_id
      WHERE ${projectScopeSql(reader, 'p')}
      GROUP BY p.id, p.name
      ORDER BY count(DISTINCT m.id)::int DESC
      LIMIT 20
    )
  `;
}

/**
 * The whole search, in one statement.
 *
 * The rows come back tagged with what they are, so one result set carries
 * the results, the three facet lists and the total. The service reads the
 * tag and puts each row in its place.
 *
 * The `ord` column carries the order each list was already in. A union
 * does not promise to keep the order of its branches, so the order is
 * stated rather than assumed.
 *
 * The reader's own verdict comes along with each result row, so a result
 * card can show what this developer already said about the fix and let
 * them answer without opening the article. It is resolved here, in the
 * one query that returns the results, rather than fetched per card: a
 * card that cannot say what you said about it would ask you again, and a
 * request per card is a request per card.
 *
 * The excerpt is built from the page's rows rather than from the whole
 * matched set. `ts_headline` is the most expensive expression in the
 * query and there is no reason to pay for it for an article that is not
 * on the page.
 */
export function searchQuery(
  classified: ClassifiedQuery,
  reader: AuthenticatedUser,
  filters: SearchFilters,
  tagIds: string[],
  limit: number,
  offset: number,
  weights: {
    textRank: number;
    fingerprintExact: number;
    verificationRate: number;
    recency: number;
    popularity: number;
  },
  penalties: { outdated: number },
  halfLifeDays: number,
  popularityMinImpressions: number,
): Prisma.Sql {
  const score = scoreExpression(weights, penalties, halfLifeDays, popularityMinImpressions);

  return Prisma.sql`
    WITH ${paramsCte(classified)},
    ${matchedCte(classified, reader, filters, tagIds)},
    scored AS (
      SELECT m.*, ${score} AS score
      FROM matched m
    ),
    page AS (
      SELECT
        row_number() OVER (ORDER BY score DESC, updated_at DESC) AS ord,
        s.*
      FROM scored s
      ORDER BY score DESC, updated_at DESC
      LIMIT ${limit} OFFSET ${offset}
    ),
    results AS (
      SELECT
        pg.id, pg.slug, pg.title, pg.symptom, pg.classification, pg.status,
        pg.client_id, pg.project_id, pg.version_scope, pg.published_at, pg.updated_at,
        ts_headline(
          'english',
          replace(replace(pg.symptom, ${HIGHLIGHT_START}, ''), ${HIGHLIGHT_END}, ''),
          websearch_to_tsquery('english', ${classified.terms}),
          ${HIGHLIGHT_OPTIONS}
        ) AS headline,
        pg.v_worked, pg.v_total,
        (
          SELECT mv.outcome
          FROM verifications mv
          WHERE mv.article_id = pg.id
            AND mv.created_by = ${reader.id}::uuid
            AND mv.deleted_at IS NULL
          LIMIT 1
        ) AS my_outcome,
        pg.score,
        pg.ord
      FROM page pg
    ),
    ${facetCtes(reader)},
    totals AS (
      SELECT count(*)::int AS total FROM matched
    )
    SELECT kind, payload
    FROM (
      SELECT 'result'::text AS kind, r.ord AS ord, to_jsonb(r) AS payload FROM results r
      UNION ALL
      SELECT 'tag'::text, f.ord, to_jsonb(f) FROM tag_facets f
      UNION ALL
      SELECT 'client'::text, f.ord, to_jsonb(f) FROM client_facets f
      UNION ALL
      SELECT 'project'::text, f.ord, to_jsonb(f) FROM project_facets f
      UNION ALL
      SELECT 'total'::text, 0, to_jsonb(t) FROM totals t
    ) u
    ORDER BY kind, ord
  `;
}

/**
 * The trigram threshold the search runs at.
 *
 * The `%` operator reads the session's `pg_trgm.similarity_threshold`, and
 * the search sets it rather than trusting the server's default, because
 * the floor the ranking was built with is a decision of this application
 * and not of whoever configured the database.
 */
export const SIGNATURE_SIMILARITY_THRESHOLD = String(
  SEARCH_DEFAULTS.signatureSimilarityFloor,
);
