import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { PinoLogger } from 'nestjs-pino';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/configuration';
import { describeDatabaseError } from '../common/logging/sanitize';
import type { Database } from './types';

/**
 * How often the audit log is swept.
 *
 * An hour is often enough that the table does not grow without bound and
 * rare enough that the sweep is not a thing anybody notices.
 */
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Removing the audit rows that have aged out.
 *
 * The audit log is kept for years, and years is a long time for a table
 * that only ever grows. The sweep takes away the rows that are older
 * than the window and says how many it took, so that the growth of the
 * table is something a person can watch rather than something they find
 * out about.
 *
 * The removal is the function `app_purge_audit_log`, which is
 * `SECURITY DEFINER` because the application role may not delete a row
 * of `audit_log`. See migration 026.
 */
@Injectable()
export class AuditRetentionService implements OnModuleInit, OnModuleDestroy {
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
   * Remove the audit rows that are older than the window.
   *
   * A failure here is written down and nothing else: the sweep is
   * housekeeping, and a sweep that cannot run is not a reason to take
   * the service down.
   */
  async sweep(): Promise<void> {
    try {
      const rows = await sql<{ removed: number }>`
        select app_purge_audit_log(${this.config.auditRetentionDays}::int) as removed
      `.execute(this.db);

      const removed = Number(rows.rows[0]?.removed ?? 0);

      if (removed > 0) {
        this.logger.info({
          event: 'audit.purged',
          outcome: 'success',
          rows_removed: removed,
          retention_days: this.config.auditRetentionDays,
        });
      }
    } catch (error) {
      this.logger.warn({
        event: 'audit.purge_failed',
        outcome: 'error',
        retention_days: this.config.auditRetentionDays,
        ...describeDatabaseError(error),
      });
    }
  }
}
