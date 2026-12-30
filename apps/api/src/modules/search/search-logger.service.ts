import { Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { SEARCH_DEFAULTS, type ArticleSummary, type SearchFilters } from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { describeDatabaseError } from '../../common/logging/sanitize';
import { redactSecrets } from '../../common/logging/redact-secrets';
import { MetricsService } from '../../common/metrics/metrics.service';
import { normaliseForGrouping } from './query-classifier';
import { SearchAnalyticsRepository } from './search-analytics.repository';
import type { ClassifiedQuery } from './search.types';

/**
 * Recording what was searched for.
 *
 * Every search is logged with its result count. Zero-result searches are
 * the raw material for the unmet-demand dashboard, which tells the team
 * what to write articles about next, arguably the highest-leverage page
 * in the system, because it turns the knowledge base from a passive archive
 * into a ranked work queue.
 *
 * This is separate from the search itself because it is a different kind
 * of work: the search answers a question now, the log builds up evidence
 * about what to build later. And the log must never be able to fail the
 * search, so the write is caught here, not allowed to escape.
 *
 * The text is redacted on the way in. The product is built around pasting
 * stack traces into the search box, and a stack trace routinely carries a
 * connection string, a bearer token or a password. The raw text used to be
 * written verbatim, which put whatever a user pasted into a table that
 * every administrator can read, with no retention bound and no record of
 * who read it. The search itself still runs on the text the caller sent;
 * it is only the copy that is kept that is cleaned.
 */
@Injectable()
export class SearchLoggerService {
  constructor(
    private readonly analytics: SearchAnalyticsRepository,
    private readonly logger: PinoLogger,
    private readonly metrics: MetricsService,
  ) {}

  async record(
    user: AuthenticatedUser,
    classified: ClassifiedQuery,
    filters: SearchFilters,
    resultCount: number,
    results: ArticleSummary[],
  ): Promise<void> {
    if (!classified.raw.trim()) return;

    /**
     * The credentials are taken out of both copies of the query.
     *
     * The normalised form is derived from the raw one, so it can hold the
     * same credential in a different shape. Both are redacted, and the
     * count is recorded so that a deployment can see how often a search
     * carries something that should not have been pasted.
     */
    const raw = redactSecrets(classified.raw);
    const normalized = redactSecrets(
      classified.normalized || normaliseForGrouping(classified.raw),
    );

    if (raw.removed + normalized.removed > 0) {
      this.metrics.increment('iqz_search_queries_redacted_total');
      this.logger.info({
        event: 'search.query_redacted',
        outcome: 'success',
        removed: raw.removed + normalized.removed,
        actor_id: user.id,
      });
    }

    if (raw.remaining + normalized.remaining > 0) {
      this.metrics.increment('iqz_search_queries_unredacted_total');
      this.logger.warn({
        event: 'search.query_not_fully_redacted',
        outcome: 'error',
        remaining: raw.remaining + normalized.remaining,
        actor_id: user.id,
      });
    }

    try {
      await this.analytics.recordSearch(user, {
        /**
         * The controller has already refused anything longer, so the slice
         * never truncates today. It stays as the guarantee that the column
         * cannot be overfilled by a caller that reaches this service from
         * somewhere else, and it uses the same limit the controller
         * enforces so the two cannot drift.
         */
        rawQuery: raw.text.slice(0, SEARCH_DEFAULTS.maxQueryLength),
        normalizedQuery: normalized.text.slice(0, SEARCH_DEFAULTS.maxQueryLength),
        kind: classified.kind,
        filters: (filters ?? {}) as Record<string, unknown>,
        resultCount,
        impressions: results.map((result, index) => ({
          articleId: result.id,
          position: index + 1,
        })),
      });
    } catch (error) {
      /**
       * Impressions are analytics, not user-facing. A failure here must
       * never take down the search that produced it.
       *
       * The error is reduced first. A database error carries the
       * statement that failed, and the statement carries the table and
       * the columns.
       */
      this.logger.warn({
        event: 'search.not_recorded',
        outcome: 'error',
        ...describeDatabaseError(error),
      });
    }
  }
}
