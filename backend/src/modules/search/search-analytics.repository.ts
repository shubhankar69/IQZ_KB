import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, updateStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the search analytics tables: `search_queries` and
 * `article_impressions`.
 *
 * They live together because they are written together: a query row
 * without its impressions, or impressions without their query, is not a
 * state the system can be in. One transaction, one owner.
 *
 * The repository knows about rows and nothing else. It does not decide
 * that a failed write must not fail the search: that is the caller's
 * policy, and the caller is the one that catches.
 */
@Injectable()
export class SearchAnalyticsRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * Record a search and the articles it showed.
   *
   * The writes happen as the searching user. The impressions insert needs
   * `ON CONFLICT DO NOTHING`, and Postgres applies Row Level Security to
   * the conflict scan: run outside a user context the scan cannot see the
   * articles, and Postgres raises "new row violates row-level security
   * policy" instead of doing nothing.
   */
  async recordSearch(
    user: AuthenticatedUser,
    input: {
      rawQuery: string;
      normalizedQuery: string;
      kind: 'text' | 'stack_trace' | 'error_code';
      filters: Record<string, unknown>;
      resultCount: number;
      impressions: Array<{ articleId: string; position: number }>;
    },
  ): Promise<void> {
    await withUser(this.db, user.id, async (trx) => {
      const inserted = await trx
        .insertInto('search_queries')
        .values({
          raw_query: input.rawQuery,
          normalized_query: input.normalizedQuery,
          query_kind: input.kind,
          filters: input.filters,
          result_count: input.resultCount,
          ...createStamp(user.id),
        })
        .returning('id')
        .execute();

      const queryId = inserted[0]?.id;
      if (!queryId || input.impressions.length === 0) return;

      /**
       * The impressions are inserted in article order.
       *
       * Inserting an impression moves the article's counters, and moving
       * a counter locks the article row. Two searches that surfaced the
       * same article would therefore wait for one another, and if they
       * locked the articles in different orders they would wait for one
       * another in a circle. Locking in one order is what stops that,
       * and the order is the article id.
       *
       * The position each impression was shown at is kept as it was: it
       * says where the article appeared in the results, which has nothing
       * to do with the order the rows are written in.
       */
      const ordered = [...input.impressions].sort((a, b) =>
        a.articleId < b.articleId ? -1 : a.articleId > b.articleId ? 1 : 0,
      );

      await trx
        .insertInto('article_impressions')
        .values(
          ordered.map((impression) => ({
            query_id: queryId,
            article_id: impression.articleId,
            position: impression.position,
            clicked: false,
            ...createStamp(user.id),
          })),
        )
        .onConflict((oc) => oc.columns(['query_id', 'article_id']).doNothing())
        .execute();
    });
  }

  /**
   * The most recent search this user ran.
   *
   * A click is attached to the search that produced it, not to the
   * article: that is what makes it a signal about *that search* rather
   * than about the article in general.
   */
  async latestQueryId(user: AuthenticatedUser): Promise<string | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('search_queries')
        .where('search_queries.deleted_at', 'is', null)
        .select('id')
        .where('created_by', '=', user.id)
        .orderBy('created_at', 'desc')
        .limit(1)
        .execute(),
    );

    return rows[0]?.id;
  }

  /**
   * Mark the impression of an article within a search as clicked.
   */
  async markClicked(
    user: AuthenticatedUser,
    queryId: string,
    articleId: string,
  ): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('article_impressions')
        .set({ clicked: true, ...updateStamp(user.id) })
        .where('query_id', '=', queryId)
        .where('article_id', '=', articleId)
        .execute(),
    );
  }
}
