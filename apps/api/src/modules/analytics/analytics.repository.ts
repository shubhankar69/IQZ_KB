import { Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import type { Database, SearchQuerySelect, TagSelect } from '../../db/types';
import { withUser } from '../../db/database';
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
  constructor(private readonly db: Kysely<Database>) {}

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
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('search_queries')
        .where('search_queries.deleted_at', 'is', null)
        .select([
          'search_queries.normalized_query',
          (eb) => eb.fn.count('search_queries.id').as('search_count'),
          (eb) => eb.fn.max('search_queries.created_at').as('last_searched_at'),
          /**
           * Kysely has no `arrayAgg` helper, and the distinct list of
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
          sql<string[]>`(array_agg(DISTINCT search_queries.raw_query ORDER BY search_queries.raw_query))[1:${UNMET_DEMAND_EXAMPLES}]`.as(
            'example_raw_queries',
          ),
        ])
        .where('result_count', '=', 0)
        .groupBy('search_queries.normalized_query')
        .orderBy('search_count', 'desc')
        .limit(limit)
        .execute(),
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
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('tags')
        .where('tags.deleted_at', 'is', null)
        .leftJoin('article_tags', 'article_tags.tag_id', 'tags.id')
        .leftJoin('articles', 'articles.id', 'article_tags.article_id')
        .select(['tags.id', 'tags.slug', 'tags.display_name', 'tags.kind'])
        .select((eb) =>
          eb.fn
            .count('article_tags.article_id')
            .filterWhere('article_tags.deleted_at', 'is', null)
            .filterWhere('articles.deleted_at', 'is', null)
            .as('article_count'),
        )
        .groupBy(['tags.id', 'tags.slug', 'tags.display_name', 'tags.kind'])
        .orderBy('article_count', 'desc')
        .execute(),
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
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('search_queries')
        .where('search_queries.deleted_at', 'is', null)
        .where('search_queries.created_by', '=', user.id)
        .select([
          'id',
          'raw_query',
          'normalized_query',
          'query_kind',
          'result_count',
          'created_at',
        ])
        .orderBy('created_at', 'desc')
        .limit(limit)
        .execute(),
    );
  }
}
