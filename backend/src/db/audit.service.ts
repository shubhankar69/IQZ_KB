import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PinoLogger } from 'nestjs-pino';
import type { AuditAction, AuditEntityType } from '../shared';
import { describeError } from '../common/logging/sanitize';
import { currentRequestId } from '../common/logging/request-context';
import { MetricsService } from '../common/metrics/metrics.service';

/**
 * Writing to the audit log.
 *
 * The audit log is the record of every privileged action: a publish, an
 * edit, a reveal, a role change. It is written from a dozen services, and
 * the rule that governs it is the same in each: the row is written *as the
 * administrator*, not as the acting user, because the actor may not have
 * read access to the entity they are auditing.
 *
 * The insert is written on the application connection, which carries no
 * identity, because the actor of an action may not have read access to
 * the entity they are auditing. The database still decides who may read
 * the rows back: Row Level Security restricts a read to a transaction
 * whose user is an administrator (migration 025), and the rows cannot be
 * changed at all, because the application role holds INSERT and SELECT
 * only and a trigger refuses an UPDATE or a DELETE even if a grant is
 * restored. See migration 011.
 *
 * Having the rule in one place means it cannot drift: an action that
 * forgets to record itself is the failure mode this prevents.
 *
 * The action and entity vocabularies live in the shared package, because
 * the admin console filters by them and the two must agree.
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly db: PrismaClient,
    private readonly logger: PinoLogger,
    private readonly metrics: MetricsService,
  ) {}

  /**
   * Record an action.
   *
   * The actor is who did it; the entity is what they did it to. Both are
   * required: an audit entry without an entity is a note, and one
   * without an actor is unattributable.
   *
   * The insert must not return anything. Row Level Security on
   * `audit_log` restricts reading to an administrator (migration 025),
   * and an `INSERT ... RETURNING` applies that policy to the row it
   * returns, so an insert that asked for the id back would fail for
   * every caller who is not one. See migration 025.
   *
   * `createMany` is what does that. `create` returns the row it made,
   * which is the same thing as asking for it back, and it would fail for
   * the same reason.
   */
  async record(
    actorId: string | null,
    action: AuditAction,
    entityType: AuditEntityType,
    entityId: string | null,
    meta: Record<string, unknown> = {},
  ): Promise<void> {
    await this.db.audit_log.createMany({
      data: {
        actor_id: actorId,
        action,
        entity_type: entityType,
        entity_id: entityId,
        meta: meta as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * Record an action, and never fail the caller over it.
   *
   * Some actions are recorded on a path that a request cannot survive
   * failing: the reconciliation that grants a user access to a client
   * runs while the token is being resolved, and a busy audit table would
   * otherwise take every sign-in down with it.
   *
   * So the write is caught, and the failure is written down. The line is
   * the same one the security events write, with the same fields, so a
   * deployment watching for a missing record does not have to know which
   * kind of action was not written.
   *
   * The action was applied either way: a row that was not written is a
   * hole in the evidence, not a failure of the action.
   */
  async recordSafely(
    actorId: string | null,
    action: AuditAction,
    entityType: AuditEntityType,
    entityId: string | null,
    meta: Record<string, unknown> = {},
  ): Promise<boolean> {
    try {
      await this.record(actorId, action, entityType, entityId, meta);

      return true;
    } catch (error) {
      this.logger.error({
        type: 'security',
        event: 'audit.write_failed',
        outcome: 'error',
        audit_event: action,
        actor_id: actorId ?? null,
        request_id: currentRequestId() ?? null,
        ...describeError(error),
      });

      this.metrics.increment('iqz_audit_write_failures_total');

      return false;
    }
  }
}
