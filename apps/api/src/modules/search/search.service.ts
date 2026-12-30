import { Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import {
  RANKING_PENALTIES,
  RANKING_WEIGHTS,
  masksExcerpt,
  POPULARITY_MIN_IMPRESSIONS,
  RECENCY_HALF_LIFE_DAYS,
  SEARCH_DEFAULTS,
  type ArticleSummary,
  type SearchResponse,
  type VerificationOutcome,
} from '@iqz-kb/shared';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { TagsService } from '../tags/tags.service';
import { toExcerptSegments } from './excerpt';
import { classifyQuery } from './query-classifier';
import { SearchLoggerService } from './search-logger.service';
import {
  searchQuery,
  SIGNATURE_SIMILARITY_THRESHOLD,
} from './search-query';
import type { ClassifiedQuery, SearchParams } from './search.types';

/**
 * A row of the search result set.
 *
 * The one statement returns rows of different shapes, so every row says
 * what it is and carries its own fields.
 */
interface SearchRow {
  kind: 'result' | 'tag' | 'client' | 'project' | 'total';
  payload: Record<string, unknown>;
}

/**
 * The search.
 *
 * This service orchestrates: classify the query, retrieve, count the
 * facets, and hand the result to the logger. The SQL lives in
 * `search-query.ts` and the logging in `search-logger.service.ts`, because
 * those are two different things that happened to start out in one method.
 */
@Injectable()
export class SearchService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly tags: TagsService,
    private readonly logger: SearchLoggerService,
  ) {}

  async search(user: AuthenticatedUser, params: SearchParams): Promise<SearchResponse> {
    const startedAt = Date.now();

    const classified = classifyQuery(params.query);
    const page = Math.max(1, params.page);
    const limit = SEARCH_DEFAULTS.pageSize;
    const offset = (page - 1) * limit;

    // Resolve tag slugs to ids so the filter can run inside the query.
    const tagIds = await this.resolveTagIds(params.filters.tags ?? []);

    const found = await this.runQuery(user, classified, params, tagIds, limit, offset);

    const tookMs = Date.now() - startedAt;

    // Record the query for the unmet-demand dashboard. A zero-result search
    // is the most valuable signal in the system: it says what is missing.
    await this.logger.record(user, classified, params.filters, found.total, found.results);

    return {
      query: params.query,
      kind: classified.kind,
      detectedException: classified.exceptionClass,
      results: found.results,
      total: found.total,
      facets: found.facets,
      tookMs,
    };
  }

  /**
   * The retrieval query, the facets and the total, in one statement.
   */
  private async runQuery(
    user: AuthenticatedUser,
    classified: ClassifiedQuery,
    params: SearchParams,
    tagIds: string[],
    limit: number,
    offset: number,
  ): Promise<{
    results: ArticleSummary[];
    total: number;
    facets: SearchResponse['facets'];
  }> {
    const query = searchQuery(
      classified,
      user,
      params.filters,
      tagIds,
      limit,
      offset,
      RANKING_WEIGHTS,
      RANKING_PENALTIES,
      RECENCY_HALF_LIFE_DAYS,
      POPULARITY_MIN_IMPRESSIONS,
    );

    const result = await withUser(this.db, user.id, async (trx) => {
      /**
       * The trigram threshold the search runs at.
       *
       * The `%` operator reads it from the session, so it is set here
       * rather than left to whatever the server was configured with. The
       * floor is a decision of the ranking, and the ranking must not
       * depend on the database's defaults.
       */
      await sql`select set_config('pg_trgm.similarity_threshold', ${SIGNATURE_SIMILARITY_THRESHOLD}, true)`.execute(
        trx,
      );

      return query.execute(trx);
    });

    const rows = result.rows as unknown as SearchRow[];

    const resultRows = rows.filter((row) => row.kind === 'result').map((row) => row.payload);
    const tagRows = rows.filter((row) => row.kind === 'tag').map((row) => row.payload);
    const clientRows = rows.filter((row) => row.kind === 'client').map((row) => row.payload);
    const projectRows = rows.filter((row) => row.kind === 'project').map((row) => row.payload);
    const totalRow = rows.find((row) => row.kind === 'total');

    /**
     * The total.
     *
     * It comes from the same statement as the results, so a page past the
     * end of the result set still reports what matched. A page that
     * returns no rows used to report nothing at all, which meant the
     * search reported zero results for a search that had matched
     * hundreds, and the dashboard recorded a gap that did not exist.
     */
    const total = Number((totalRow?.payload?.total as number | undefined) ?? 0);

    // The tags for the whole page, in one query.
    const tagsByArticle = await this.tags.forArticles(resultRows.map((row) => row.id as string));

    /**
     * The excerpt is redacted when the classification masks it.
     *
     * A search result is the shape that leaks: it is the list that gets
     * screenshotted, pasted into a ticket, and read over somebody's
     * shoulder. The title stays (a result with no title is not a result) but
     * the symptom and the highlighted fragment are the text that would go
     * with it.
     *
     * The rows are still matched on their full text. Redacting the excerpt
     * changes what the reader is shown, not what the search can find.
     */
    const results: ArticleSummary[] = resultRows.map((row) => {
      const classification = row.classification as ArticleSummary['classification'];
      const excerptRestricted = masksExcerpt(classification);

      return {
        id: row.id as string,
        slug: row.slug as string,
        title: row.title as string,
        symptom: excerptRestricted ? '' : (row.symptom as string),
        classification,
        status: row.status as ArticleSummary['status'],
        clientId: (row.client_id as string | null) ?? null,
        projectId: (row.project_id as string | null) ?? null,
        tags: tagsByArticle.get(row.id as string) ?? [],
        versionScope: (row.version_scope as string | null) ?? null,
        workedCount: Number(row.v_worked ?? 0),
        totalCount: Number(row.v_total ?? 0),
        publishedAt: row.published_at ? new Date(row.published_at as string).toISOString() : null,
        updatedAt: new Date(row.updated_at as string).toISOString(),
        headline: excerptRestricted ? null : toExcerptSegments((row.headline as string | null) ?? ''),
        /**
         * What this reader said about the fix, or `null` when they have
         * not said anything. It is `null` and not `undefined` here
         * because this list *does* say: `undefined` is what the lists
         * that do not know use, and a card that cannot tell the two apart
         * would ask a developer who has already answered.
         */
        myOutcome: (row.my_outcome as VerificationOutcome | null) ?? null,
        excerptRestricted,
      };
    });

    return {
      results,
      total,
      facets: {
        tags: tagRows.map((row) => ({
          slug: row.ref as string,
          displayName: row.name as string,
          count: Number(row.hits ?? 0),
        })),
        clients: clientRows.map((row) => ({
          id: row.ref as string,
          name: row.name as string,
          count: Number(row.hits ?? 0),
        })),
        projects: projectRows.map((row) => ({
          id: row.ref as string,
          name: row.name as string,
          count: Number(row.hits ?? 0),
        })),
      },
    };
  }

  private async resolveTagIds(slugs: string[]): Promise<string[]> {
    if (slugs.length === 0) return [];

    return this.tags.idsForSlugs(slugs);
  }
}
