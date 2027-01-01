import { Injectable } from '@nestjs/common';
import type { CoverageEntry, UnmetDemandEntry } from '../../shared';
import { AuditService } from '../../db/audit.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { AnalyticsRepository } from './analytics.repository';

/**
 * What the knowledge base is missing.
 *
 * The unmet-demand list is the highest-leverage page in the product for a
 * small team. It turns the knowledge base from a passive archive into a
 * ranked work queue: these are the questions developers asked and the KB
 * failed to answer.
 *
 * Whose searches appear is decided by the rule in the repository: an
 * administrator sees every row and a developer sees only their own. The
 * rule is applied in the query rather than left to the `search_queries`
 * policy, so the answer is the same whichever role the application
 * connects as.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly analytics: AnalyticsRepository,
    private readonly audit: AuditService,
  ) {}

  /**
   * Searches that returned nothing.
   *
   * The count is the whole point: a question asked twenty-nine times
   * outranks one asked once.
   */
  async unmetDemand(
    user: AuthenticatedUser,
    limit = 50,
  ): Promise<UnmetDemandEntry[]> {
    const rows = await this.analytics.unmetDemand(user, limit);

    /**
     * The read is recorded.
     *
     * The rows are the search text of everybody who has used the system,
     * not the caller's own: the rule admits an administrator to every
     * row. A read of other people's searches is something somebody did,
     * and the record of what somebody did is the point of the audit log.
     *
     * A developer sees only their own rows, so there is nothing to
     * record: a person reading their own history is not a privileged
     * act, and a table full of those rows would be noise.
     *
     * The entity is the reader, as it is for a read of the audit log
     * itself. The data that was read belongs to many people and has no
     * one entity to point at.
     */
    if (user.role === 'admin') {
      await this.audit.recordSafely(user.id, 'search.read', 'user', user.id, {
        route: '/api/dashboard/unmet-demand',
        limit,
        rows_returned: rows.length,
      });
    }

    return rows.map((row) => ({
      normalizedQuery: row.normalized_query,
      searchCount: Number(row.search_count),
      lastSearchedAt: new Date(row.last_searched_at as unknown as string).toISOString(),
      exampleRawQueries: (row.example_raw_queries as string[] | null) ?? [],
    }));
  }

  /**
   * Tag coverage: where the knowledge base is thin.
   */
  async coverage(user: AuthenticatedUser): Promise<CoverageEntry[]> {
    const rows = await this.analytics.coverage(user);

    return rows.map((r) => ({
      tagSlug: r.slug,
      tagName: r.display_name,
      kind: r.kind,
      articleCount: Number(r.article_count ?? 0),
    }));
  }

  /**
   * Recent searches by the signed-in user, so they can pick up where they
   * left off.
   */
  async mySearches(user: AuthenticatedUser, limit = 25) {
    const rows = await this.analytics.mySearches(user, limit);

    return rows.map((r) => ({
      id: r.id,
      rawQuery: r.raw_query,
      normalizedQuery: r.normalized_query,
      kind: r.query_kind,
      resultCount: r.result_count,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }
}
