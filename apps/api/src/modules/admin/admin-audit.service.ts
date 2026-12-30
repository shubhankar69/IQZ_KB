import { Injectable } from '@nestjs/common';
import type { AuditEntry, AuditLogPage } from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { SecurityAuditLoggerService } from '../../common/security-audit-logger.service';
import type { AuditFilters } from './admin.types';
import { AuditLogRepository } from './audit-log.repository';

/**
 * The audit log.
 *
 * Append-only, and read-only here: the log is written by whichever
 * service performed the action, and this one only reads it back.
 */
@Injectable()
export class AdminAuditService {
  constructor(
    private readonly log: AuditLogRepository,
    private readonly security: SecurityAuditLoggerService,
  ) {}

  /**
   * The audit log, newest first.
   *
   * The entity label is resolved by looking the entity up in the table it
   * belongs to. A row whose entity has since been deleted shows its id
   * alone, which is the honest answer.
   */
  async auditLog(
    user: AuthenticatedUser,
    filters: AuditFilters,
  ): Promise<AuditLogPage> {
    const limit = Math.min(filters.limit ?? 50, 200);
    const offset = Math.max(filters.offset ?? 0, 0);

    const [rows, total] = await Promise.all([
      this.log.list(user, filters, limit, offset),
      this.log.count(user, filters),
    ]);

    /**
     * The read is on the record too.
     *
     * The audit log is the evidence, and reading the evidence is
     * something somebody did. An administrator who read the log and
     * found nothing is not the same as an administrator who never read
     * it, and only the record tells the two apart.
     */
    await this.security.record({
      event: 'audit.read',
      outcome: 'success',
      actorId: user.id,
      details: {
        page_limit: limit,
        page_offset: offset,
        rows_returned: rows.length,
        rows_matched: total,
        filter_action: filters.action ?? null,
        filter_entity_type: filters.entityType ?? null,
      },
    });

    // The labels are resolved after the page is known, because they are
    // the labels of the entities *on this page*.
    const pageLabels = await this.log.resolveLabels(user, rows);

    const entries: AuditEntry[] = rows.map((row) => ({
      id: String(row.id),
      actorId: row.actor_id,
      actorName: row.actor_name ?? null,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      entityLabel: row.entity_id ? (pageLabels.get(row.entity_id) ?? null) : null,
      meta: (row.meta ?? {}) as Record<string, unknown>,
      createdAt: row.created_at.toISOString(),
    }));

    return { entries, total, limit, offset };
  }
}
