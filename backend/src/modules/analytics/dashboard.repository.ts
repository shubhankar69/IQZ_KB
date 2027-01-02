import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { withUser } from '../../db/database';
import { articleScopeSql } from '../../db/visibility';
import { seesEverySecret, secretScopeSql } from '../articles/secret-visibility';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the dashboard.
 *
 * The dashboard is a set of aggregates over the whole corpus: how many
 * articles there are, how many were written this month, whether the
 * searches are landing, whether the fixes hold up. Every one of them is
 * a scan rather than a lookup, and every one of them has to carry the
 * read rules in the query, the way the rest of the application does.
 *
 * The rules are in the query rather than in a policy because a policy is
 * a second copy of a rule the application already enforces, and a
 * connection that bypasses the policies - a superuser, or a role with
 * `BYPASSRLS` - would hand a signed-in developer the counts of
 * articles they may not read.
 *
 * The repository knows about rows. What a row *means* belongs to the
 * service.
 */

/**
 * The tables the search clause may be written against.
 *
 * The same shape as the scope clauses in `db/visibility.ts`: the alias
 * is one of a fixed set of strings, so the identifiers are quoted here
 * rather than carried into the template as text.
 */
const SEARCH_ALIASES = {
  q: '"q"."created_by"',
  search_queries: '"search_queries"."created_by"',
} as const;

/** The alias a search clause may be written against. */
type SearchAlias = keyof typeof SEARCH_ALIASES;

/**
 * The articles this reader may see, as a clause.
 *
 * A curator sees every article, so the clause is not applied to them at
 * all: a clause that matches every row is a cost with no purpose.
 */
function articleClause(user: AuthenticatedUser, alias: 'a'): Prisma.Sql {
  return articleScopeSql(user, alias);
}

/**
 * The secret articles this reader may see, as a clause.
 *
 * The same reasoning as the article clause: a curator sees every secret
 * article, and everybody else sees the ones they wrote and nothing else.
 * A `secret` article is hidden from every list but its author's and the
 * curators', and an aggregate is a list.
 */
function secretClause(user: AuthenticatedUser, alias: 'a'): Prisma.Sql {
  return seesEverySecret(user) ? Prisma.sql`true` : secretScopeSql(user, alias);
}

/**
 * Whose searches are counted.
 *
 * An administrator sees every row and everybody else sees only their
 * own. This is the rule the unmet-demand query already states, and the
 * reason it is stated: a raw query is whatever a developer pasted, and
 * it is usually a stack trace.
 *
 * An editor is not an administrator here. The rule that lets an
 * administrator read other people's searches is a rule about raw text
 * and it is not widened to a second role without a reason.
 */
function searchOwner(user: AuthenticatedUser, alias: SearchAlias): Prisma.Sql {
  if (user.role === 'admin') return Prisma.sql`true`;

  return Prisma.sql`${Prisma.raw(SEARCH_ALIASES[alias])} = ${user.id}::uuid`;
}

/** The row the summary query answers with. */
export interface DashboardSummaryRow {
  published: number;
  outdated: number;
  drafts: number;
  archived: number;
  never_verified: number;
  articles_created: number;
  articles_published: number;
  searches: number;
  zero_result_searches: number;
  views: number;
  total_views: number;
  worked: number;
  did_not_work: number;
  different_cause: number;
  verifications: number;
}

/** One row of a grouped series. */
export interface DashboardSeriesRow {
  series: string;
  at: Date | string;
  n: number;
}

/** One person's publishing in one bucket. */
export interface DashboardContributorRow {
  id: string;
  display_name: string;
  at: Date | string;
  published_count: number;
}

/** One article in the readership list. */
export interface DashboardReadershipRow {
  slug: string;
  title: string;
  views: number;
  verification_rate: number | null;
  updated_at: Date | string;
}

/** One article that needs somebody to look at it. */
export interface DashboardArticleHealthRow {
  slug: string;
  title: string;
  status: string;
  updated_at: Date | string;
  views: number;
}

@Injectable()
export class DashboardRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The numbers at the top of the dashboard.
   *
   * One statement, because a dashboard is a page of numbers and a page
   * of numbers that costs six round trips is a page that arrives in
   * pieces. The scopes are carried into the statement as they are: the
   * articles by the rule in `db/visibility.ts`, the searches by the rule
   * above, and the secret articles by the rule in the articles module.
   *
   * The window is carried in the same way. The things that happened
   * inside it are counted inside it: the searches, the reads and the
   * verdicts. The things that are the state of the corpus rather than
   * an event in it are counted as they are, because "the articles in
   * circulation" is a fact about now and not about the window.
   */
  async summary(user: AuthenticatedUser, from: Date): Promise<DashboardSummaryRow> {
    const scope = articleClause(user, 'a');
    const secret = secretClause(user, 'a');
    const owner = searchOwner(user, 'q');

    const rows = await withUser(this.db, user.id, (tx) =>
      tx.$queryRaw<DashboardSummaryRow[]>`
        WITH scoped AS (
          SELECT a.id, a.status, a.created_at, a.published_at, a.view_count
            FROM articles a
           WHERE a.deleted_at IS NULL
             AND ${scope}
             AND ${secret}
        ),
        article_counts AS (
          SELECT
            count(*) FILTER (WHERE status = 'published'::article_status)::int AS published,
            count(*) FILTER (WHERE status = 'outdated'::article_status)::int AS outdated,
            count(*) FILTER (WHERE status = 'draft'::article_status)::int AS drafts,
            count(*) FILTER (WHERE status = 'archived'::article_status)::int AS archived,
            count(*) FILTER (WHERE created_at >= ${from})::int AS articles_created,
            count(*) FILTER (WHERE published_at IS NOT NULL AND published_at >= ${from})::int AS articles_published,
            coalesce(sum(view_count), 0)::int AS total_views
          FROM scoped
        ),
        unverified AS (
          SELECT count(*)::int AS never_verified
            FROM scoped s
           WHERE s.status IN ('published'::article_status, 'outdated'::article_status)
             AND NOT EXISTS (
               SELECT 1 FROM verifications v
                WHERE v.article_id = s.id AND v.deleted_at IS NULL
             )
        ),
        search_counts AS (
          SELECT
            count(*)::int AS searches,
            count(*) FILTER (WHERE q.result_count = 0)::int AS zero_result_searches
          FROM search_queries q
          WHERE q.deleted_at IS NULL
            AND q.created_at >= ${from}
            AND ${owner}
        ),
        view_counts AS (
          SELECT count(*)::int AS views
            FROM article_views v
           WHERE v.deleted_at IS NULL
             AND v.created_at >= ${from}
             AND EXISTS (SELECT 1 FROM scoped s WHERE s.id = v.article_id)
        ),
        verification_counts AS (
          SELECT
            count(*)::int AS verifications,
            count(*) FILTER (WHERE v.outcome = 'worked'::verification_outcome)::int AS worked,
            count(*) FILTER (WHERE v.outcome = 'did_not_work'::verification_outcome)::int AS did_not_work,
            count(*) FILTER (WHERE v.outcome = 'different_cause'::verification_outcome)::int AS different_cause
          FROM verifications v
          WHERE v.deleted_at IS NULL
            AND v.created_at >= ${from}
            AND EXISTS (SELECT 1 FROM scoped s WHERE s.id = v.article_id)
        )
        SELECT
          article_counts.published,
          article_counts.outdated,
          article_counts.drafts,
          article_counts.archived,
          article_counts.articles_created,
          article_counts.articles_published,
          article_counts.total_views,
          unverified.never_verified,
          search_counts.searches,
          search_counts.zero_result_searches,
          view_counts.views,
          verification_counts.verifications,
          verification_counts.worked,
          verification_counts.did_not_work,
          verification_counts.different_cause
        FROM article_counts, unverified, search_counts, view_counts, verification_counts
      `,
    );

    return rows[0]!;
  }

  /**
   * The series, one row per bucket per measure.
   *
   * The five measures are unioned rather than joined, because a join
   * would need a table of buckets to join against and the buckets are
   * built where the window is known: the service knows which days the
   * window covers, and a day with nothing in it is a day with a zero in
   * it rather than a day that is missing.
   */
  async timeseries(
    user: AuthenticatedUser,
    from: Date,
    unit: 'day' | 'month',
  ): Promise<DashboardSeriesRow[]> {
    const scope = articleClause(user, 'a');
    const secret = secretClause(user, 'a');
    const owner = searchOwner(user, 'q');

    return withUser(this.db, user.id, (tx) =>
      tx.$queryRaw<DashboardSeriesRow[]>`
        SELECT 'articlesCreated'::text AS series, date_trunc(${unit}::text, a.created_at) AS at, count(*)::int AS n
          FROM articles a
         WHERE a.deleted_at IS NULL
           AND a.created_at >= ${from}
           AND ${scope}
           AND ${secret}
         GROUP BY 2
        UNION ALL
        SELECT 'articlesPublished'::text, date_trunc(${unit}::text, a.published_at), count(*)::int
          FROM articles a
         WHERE a.deleted_at IS NULL
           AND a.published_at IS NOT NULL
           AND a.published_at >= ${from}
           AND ${scope}
           AND ${secret}
         GROUP BY 2
        UNION ALL
        SELECT 'searches'::text, date_trunc(${unit}::text, q.created_at), count(*)::int
          FROM search_queries q
         WHERE q.deleted_at IS NULL
           AND q.created_at >= ${from}
           AND ${owner}
         GROUP BY 2
        UNION ALL
        SELECT 'zeroResultSearches'::text, date_trunc(${unit}::text, q.created_at), count(*)::int
          FROM search_queries q
         WHERE q.deleted_at IS NULL
           AND q.created_at >= ${from}
           AND q.result_count = 0
           AND ${owner}
         GROUP BY 2
        UNION ALL
        SELECT 'views'::text, date_trunc(${unit}::text, v.created_at), count(*)::int
          FROM article_views v
         WHERE v.deleted_at IS NULL
           AND v.created_at >= ${from}
           AND EXISTS (
             SELECT 1 FROM articles a
              WHERE a.id = v.article_id
                AND a.deleted_at IS NULL
                AND ${scope}
                AND ${secret}
           )
         GROUP BY 2
        ORDER BY 2, 1
      `,
    );
  }

  /**
   * The people who published the most articles, and when.
   *
   * The count is of the published articles: an article that was
   * published and then marked as out of date still counts, because the
   * person who published it put it into circulation, and a draft does
   * not count because nobody has seen it yet.
   *
   * The publisher is the person the article says published it, which
   * is not always the person who wrote it: an editor may publish
   * somebody else's draft.
   *
   * The rows are one per person per bucket, and the window is the
   * caller's: the list answers "who published the most in this
   * window", and the buckets say when.
   */
  async contributors(
    user: AuthenticatedUser,
    from: Date,
    unit: 'day' | 'month',
  ): Promise<DashboardContributorRow[]> {
    const scope = articleClause(user, 'a');
    const secret = secretClause(user, 'a');

    return withUser(this.db, user.id, (tx) =>
      tx.$queryRaw<DashboardContributorRow[]>`
        SELECT
          a.published_by AS id,
          u.display_name AS display_name,
          date_trunc(${unit}::text, a.published_at) AS at,
          count(*)::int AS published_count
        FROM articles a
        JOIN users u ON u.id = a.published_by
        WHERE a.deleted_at IS NULL
          AND a.published_at >= ${from}
          AND ${scope}
          AND ${secret}
        GROUP BY 1, 2, 3
        ORDER BY 1, 3
      `,
    );
  }

  /**
   * The articles people read, most read first.
   *
   * The reads are the ones inside the window, counted from the
   * recorded views rather than from the counter the article carries:
   * the counter is the reads of the article's whole life, and a card
   * that answers "what is being read now" cannot answer it with a
   * lifetime.
   *
   * Only the articles read inside the window are here. An article
   * nobody read in it has nothing to say about what is being read.
   *
   * The verification rate is beside it because a popular article
   * whose fix nobody has confirmed is the most expensive kind of
   * popular: it is read by everybody and it is wrong. It is the
   * article's own rate rather than the window's, because it is a
   * fact about the fix and not about the reads.
   */
  async readership(
    user: AuthenticatedUser,
    from: Date,
    limit: number,
  ): Promise<{ total: number; articles: DashboardReadershipRow[] }> {
    const scope = articleClause(user, 'a');
    const secret = secretClause(user, 'a');

    const rows = await withUser(this.db, user.id, (tx) =>
      tx.$queryRaw<Array<DashboardReadershipRow & { total: number }>>`
        SELECT
          a.slug,
          a.title,
          reads.views::int AS views,
          a.updated_at,
          (
            SELECT count(*) FILTER (WHERE v.outcome = 'worked'::verification_outcome)::float
              / NULLIF(count(v.id), 0)
            FROM verifications v
            WHERE v.article_id = a.id AND v.deleted_at IS NULL
          ) AS verification_rate,
          coalesce(sum(reads.views) OVER (), 0)::int AS total
        FROM articles a
        JOIN (
          SELECT article_id, count(*)::int AS views
            FROM article_views
           WHERE deleted_at IS NULL
             AND created_at >= ${from}
           GROUP BY article_id
        ) reads ON reads.article_id = a.id
        WHERE a.deleted_at IS NULL
          AND a.status IN ('published'::article_status, 'outdated'::article_status)
          AND ${scope}
          AND ${secret}
        ORDER BY reads.views DESC, a.updated_at DESC
        LIMIT ${limit}
      `,
    );

    return {
      total: rows[0]?.total ?? 0,
      articles: rows.map(({ total: _total, ...row }) => row),
    };
  }

  /**
   * The articles that need somebody to look at them.
   *
   * Three lists rather than one: an article marked outdated says so, an
   * article nobody has touched for a long time is probably out of date
   * without anybody knowing, and an article nobody has verified has a
   * fix nobody has tried.
   *
   * They are one statement with a label on each row rather than three
   * statements, because the three lists are the same columns of the
   * same table and three copies of a column list is three copies to
   * keep in step.
   */
  async articleHealth(
    user: AuthenticatedUser,
    staleBefore: Date,
    limit: number,
  ): Promise<{ outdated: DashboardArticleHealthRow[]; stale: DashboardArticleHealthRow[]; neverVerified: DashboardArticleHealthRow[] }> {
    const scope = articleClause(user, 'a');
    const secret = secretClause(user, 'a');

    const rows = await withUser(this.db, user.id, (tx) =>
      tx.$queryRaw<Array<DashboardArticleHealthRow & { kind: string }>>`
        SELECT kind, slug, title, status, updated_at, views
          FROM (
            SELECT 'outdated'::text AS kind, a.slug, a.title, a.status, a.updated_at,
                   a.view_count::int AS views,
                   row_number() OVER (ORDER BY a.updated_at ASC) AS rn
              FROM articles a
             WHERE a.deleted_at IS NULL
               AND a.status = 'outdated'::article_status
               AND ${scope}
               AND ${secret}
            UNION ALL
            SELECT 'stale'::text, a.slug, a.title, a.status, a.updated_at,
                   a.view_count::int,
                   row_number() OVER (ORDER BY a.updated_at ASC)
              FROM articles a
             WHERE a.deleted_at IS NULL
               AND a.status IN ('published'::article_status, 'outdated'::article_status)
               AND a.updated_at < ${staleBefore}
               AND ${scope}
               AND ${secret}
            UNION ALL
            SELECT 'neverVerified'::text, a.slug, a.title, a.status, a.updated_at,
                   a.view_count::int,
                   row_number() OVER (ORDER BY a.updated_at ASC)
              FROM articles a
             WHERE a.deleted_at IS NULL
               AND a.status IN ('published'::article_status, 'outdated'::article_status)
               AND NOT EXISTS (
                 SELECT 1 FROM verifications v
                  WHERE v.article_id = a.id AND v.deleted_at IS NULL
               )
               AND ${scope}
               AND ${secret}
          ) ranked
         WHERE ranked.rn <= ${limit}
         ORDER BY 1, 5
      `,
    );

    const outdated: DashboardArticleHealthRow[] = [];
    const stale: DashboardArticleHealthRow[] = [];
    const neverVerified: DashboardArticleHealthRow[] = [];

    for (const row of rows) {
      const { kind, ...entry } = row;

      if (kind === 'outdated') outdated.push(entry);
      else if (kind === 'stale') stale.push(entry);
      else if (kind === 'neverVerified') neverVerified.push(entry);
    }

    return { outdated, stale, neverVerified };
  }
}
