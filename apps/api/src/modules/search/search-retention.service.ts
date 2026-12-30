import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Kysely, sql } from 'kysely';
import type { Database } from '../../db/types';
import { APP_CONFIG } from '../../config/config.module';
import { describeDatabaseError } from '../../common/logging/sanitize';
import type { AppConfig } from '../../config/configuration';

/**
 * How often the analytics are swept.
 *
 * An hour is often enough that the table does not grow without bound and
 * rare enough that the sweep is not a thing anybody notices.
 */
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Removing the search analytics that have aged out.
 *
 * Every search writes a row: the query, the filters, how many articles
 * it found, and up to twenty impressions of the articles it showed. The
 * rows are how the unmet-demand dashboard knows what people are looking
 * for and cannot find, and they are how the popularity term in the
 * ranking knows which answers are read.
 *
 * They also grow without bound, and the growth is paid for by every later
 * search: the popularity count reads the impression rows, so a corpus of
 * searches is a corpus that every search has to walk. That is the part
 * that turns a search into an amplifier, and it is why the rows are
 * removed rather than kept forever.
 *
 * The removal is by age and only by age. The function that does it is
 * `SECURITY DEFINER`, because the application role may not delete a row
 * of `search_queries`: the analytics are append-only to everybody else,
 * and this is the one thing that may take them away.
 */
@Injectable()
export class SearchRetentionService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly db: Kysely<Database>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      void this.sweep();
    }, SWEEP_INTERVAL_MS);

    /**
     * The sweep must not be the reason the process stays alive. It is
     * housekeeping, and a service that is shutting down does not need to
     * finish a sweep.
     */
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Remove the analytics older than the retention window.
   *
   * A failure here is logged and nothing else: the sweep is housekeeping,
   * and a sweep that cannot run is not a reason to take the search down.
   */
  async sweep(): Promise<void> {
    try {
      const rows = await sql<{ removed: number }>`
        select app_purge_search_analytics(${this.config.searchRetentionDays}::int) as removed
      `.execute(this.db);

      const removed = Number(rows.rows[0]?.removed ?? 0);
      if (removed > 0) {
        this.logger.info({
          event: 'search.analytics_purged',
          outcome: 'success',
          rows_removed: removed,
          retention_days: this.config.searchRetentionDays,
        });
      }
    } catch (error) {
      this.logger.warn({
        event: 'search.analytics_purge_failed',
        outcome: 'error',
        ...describeDatabaseError(error),
      });
    }
  }
}
