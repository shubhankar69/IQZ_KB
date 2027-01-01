import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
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
 * the rows back: the application role holds INSERT and SELECT only and
 * the grant on UPDATE and DELETE was revoked (migration 025), and a
 * trigger refuses an UPDATE or a DELETE even if a grant is restored.
 * Who may read the log at all is now the application's rule, in
 * `modules/admin/audit-log.repository.ts`, which gives a reader who is
 * not an administrator an empty page. See migration 011.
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
   * The insert must not return anything. The row is written as the
   * administrator and not as the acting user, so the row it returns is
   * not the caller's to read, and an insert that asked for the id back
   * would be handing out a row of the log to the actor of the action.
   * See migration 025.
   *
   * The statement is written out rather than built by the query builder,
   * for two reasons that point the same way.
   *
   * The first is the returning clause. `create` returns the row it made,
   * which is the same thing as asking for it back, and `createMany`
   * returns a count and nothing else.
   *
   * The second is the timestamp. Prisma evaluates `@default(now())` on
   * the client and sends the value, so the row would be stamped with
   * the clock of the host the application runs on. The audit trail is
   * ordered by that column and the retention cutoff is computed against
   * it, so a host with a skewed clock reorders the trail and shifts what
   * gets purged. Leaving `created_at` out of the statement lets the
   * column's default apply, which is the database's clock, and that is
   * what the log was written with before the port.
   */
  async record(
    actorId: string | null,
    action: AuditAction,
    entityType: AuditEntityType,
    entityId: string | null,
    meta: Record<string, unknown> = {},
  ): Promise<void> {
    await this.db.$executeRaw`
      insert into audit_log (actor_id, action, entity_type, entity_id, meta)
      values (${actorId}, ${action}, ${entityType}, ${entityId}, ${JSON.stringify(meta)}::jsonb)`;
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
