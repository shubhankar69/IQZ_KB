import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { SearchQuerySelect, TagSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { articleScopeSql } from '../../db/visibility';
import { seesEverySecret, secretScopeSql } from '../articles/secret-visibility';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * How many example phrasings one gap carries.
 *
 * Ten is enough to show that a question was asked in more than one way,
 * which is what the entry is for, and small enough that one group cannot
 * drag thousands of strings into a dashboard row: a raw query is up to
 * five thousand characters, and a group with a thousand distinct
 * spellings of the same question is five megabytes of one row.
 */
export const UNMET_DEMAND_EXAMPLES = 10;

/**
 * Data access for the analytics tables.
 *
 * Two tables, read together: the searches that were run, and the tags the
 * articles are filed under. They are one repository because the coverage
 * view is a join of the two, and because a query that lives in two
 * places is a query that will be changed in one of them.
 *
 * The repository knows about rows. What a row *means* (that a group of
 * searches is a gap in the knowledge base) belongs to the service.
 */
@Injectable()
export class AnalyticsRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The searches that returned nothing.
   *
   * Grouped by the *normalised* query alone. Grouping by the raw query as
   * well (or by anything else that varies per search, such as the
   * timestamp) makes every group a single row, so the count is always
   * one and the ranking is a no-op.
   */
  async unmetDemand(
    user: AuthenticatedUser,
    limit: number,
  ): Promise<
    Array<{
      normalized_query: string;
      search_count: string | number | bigint;
      last_searched_at: Date | string | null;
      example_raw_queries: string[] | null;
    }>
  > {
    /**
     * Whose searches appear.
     *
     * The rule is the one the `search_queries` policy states: a
     * developer sees only their own searches, and an administrator sees
     * every row. The filter is applied here rather than left to the
     * policy, because a connection that bypasses the policies - a
     * superuser, or a role with `BYPASSRLS` - would otherwise hand a
     * signed-in developer the raw query text of every other developer,
     * and a raw query is usually a stack trace.
     *
     * The administrator's read of everybody's searches is a privileged
     * act, and the service records it in the audit log.
     */
    const owner =
      user.role === 'admin'
        ? Prisma.sql`true`
        : Prisma.sql`search_queries.created_by = ${user.id}::uuid`;

    return withUser(this.db, user.id, (tx) =>
      /**
       * Kysely had no `arrayAgg` helper, and the distinct list of
       * phrasings is what makes the entry useful: the same question
       * asked three ways is still one gap.
       *
       * The list is cut, and it is ordered, because an aggregate
       * over an unordered set has an arbitrary order: the ten that
       * survive the cut would be ten different strings on the next
       * call, and the same gap would look different every time it
       * was looked at. Ordering inside the aggregate puts the same
       * ten first every time.
       *
       * The cut is on the array and not on the query. The limit above
       * bounds the number of groups, and each group can hold a
       * thousand spellings of the same question, so the array is the
       * thing that had to be bounded.
       */
      tx.$queryRaw<
        Array<{
          normalized_query: string;
          search_count: string | number | bigint;
          last_searched_at: Date | string | null;
          example_raw_queries: string[] | null;
        }>
      >`
        SELECT
          search_queries.normalized_query,
          count(search_queries.id)::int AS search_count,
          max(search_queries.created_at) AS last_searched_at,
          (array_agg(DISTINCT search_queries.raw_query ORDER BY search_queries.raw_query))[1:${UNMET_DEMAND_EXAMPLES}] AS example_raw_queries
        FROM search_queries
        WHERE search_queries.deleted_at IS NULL
          AND search_queries.result_count = 0
          AND ${owner}
        GROUP BY search_queries.normalized_query
        ORDER BY search_count DESC
        LIMIT ${limit}
      `,
    );
  }

  /**
   * The tags, and how many articles are filed under each.
   */
  async coverage(
    user: AuthenticatedUser,
  ): Promise<
    Array<
      Pick<TagSelect, 'id' | 'slug' | 'display_name' | 'kind'> & {
        article_count: string | number | bigint | null;
      }
    >
  > {
    /**
     * The articles this reader may see.
     *
     * The scope is the one the rest of the application uses, carried
     * into the query rather than left to the caller. A count that
     * ignored it answered a question about the whole organisation
     * while every other panel on the same page answered one about
     * the corpus in front of the reader, and a reader whose grants
     * reach three hundred articles was shown a tag with six hundred
     * under it.
     *
     * The secret rule rides with it: a secret article is hidden from
     * every list but its author's and the curators', and an aggregate
     * is a list. A curator sees them all, so the clause is not
     * written for them.
     */
    const scope = articleScopeSql(user, 'a');
    const secret = seesEverySecret(user) ? Prisma.sql`true` : secretScopeSql(user, 'a');

    return withUser(this.db, user.id, (tx) =>
      /**
       * The count is of the links that are live and point at an article
       * that is live, in circulation and visible to the reader, and the
       * filter is inside the aggregate rather than in the join, because
       * a left join that filters in the `ON` clause is a different
       * count from a left join that filters in a `WHERE`: the first
       * keeps the tag, the second drops it.
       *
       * A draft and an archived article are not coverage. The
       * knowledge base is what a reader can reach, and a draft is
       * reachable by its author alone and an archived article by
       * nobody. Counting them made a tag look covered when no reader
       * could find anything under it.
       *
       * The tag itself is kept whatever the count is. A tag whose
       * articles are all outside the reader's grants is still a tag of
       * the taxonomy, and a thin tag is a gap in the knowledge base
       * whatever the reader happens to be granted.
       */
      tx.$queryRaw<
        Array<
          Pick<TagSelect, 'id' | 'slug' | 'display_name' | 'kind'> & {
            article_count: string | number | bigint | null;
          }
        >
      >`
        SELECT
          tags.id, tags.slug, tags.display_name, tags.kind,
          count(article_tags.article_id) FILTER (
            WHERE article_tags.deleted_at IS NULL
              AND a.deleted_at IS NULL
              AND a.status IN ('published'::article_status, 'outdated'::article_status)
              AND ${scope}
              AND ${secret}
          )::int AS article_count
        FROM tags
        LEFT JOIN article_tags ON article_tags.tag_id = tags.id
        LEFT JOIN articles a ON a.id = article_tags.article_id
        WHERE tags.deleted_at IS NULL
        GROUP BY tags.id, tags.slug, tags.display_name, tags.kind
        ORDER BY article_count DESC
      `,
    );
  }

  /**
   * The searches this user ran, most recent first.
   *
   * The owner's own searches, and only the owner's. The policy on
   * `search_queries` admits an administrator to every row, because an
   * administrator does have a legitimate need to read them for the
   * unmet-demand dashboard. That is not what this list is: it is the
   * caller's own recent searches, and it is served from a route named
   * `/me`, so the filter is applied here rather than left to the policy.
   *
   * Without the filter the route returned every user's raw query text to
   * an administrator, and it did so without an audit record, because the
   * audit covers the dashboard route and not this one. A raw query is
   * whatever the developer pasted, which is usually a stack trace.
   */
  async mySearches(
    user: AuthenticatedUser,
    limit: number,
  ): Promise<
    Array<
      Pick<
        SearchQuerySelect,
        'id' | 'raw_query' | 'normalized_query' | 'query_kind' | 'result_count' | 'created_at'
      >
    >
  > {
    return withUser(this.db, user.id, (tx) =>
      tx.search_queries.findMany({
        where: { deleted_at: null, created_by: user.id },
        select: {
          id: true,
          raw_query: true,
          normalized_query: true,
          query_kind: true,
          result_count: true,
          created_at: true,
        },
        orderBy: { created_at: 'desc' },
        take: limit,
      }),
    );
  }
}
