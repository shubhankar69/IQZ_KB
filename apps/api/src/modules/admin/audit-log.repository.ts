import { Injectable } from '@nestjs/common';
import { Kysely, sql, type ExpressionBuilder, type RawBuilder } from 'kysely';
import type { AuditEntityType } from '@iqz-kb/shared';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import type { AuditFilters } from './admin.types';

/**
 * The entity types the audit log can point at, and the table each lives in.
 *
 * The keys are the shared vocabulary, so the console's filter and the
 * labels resolved here cannot fall out of step.
 */
const ENTITY_TABLES = {
  article: { table: 'articles', column: 'title' },
  client: { table: 'clients', column: 'name' },
  project: { table: 'projects', column: 'name' },
  tag: { table: 'tags', column: 'display_name' },
  user: { table: 'users', column: 'display_name' },
  attachment: { table: 'attachments', column: 'filename' },
  /**
   * A session is not a table of its own.
   *
   * The events about a session are about a person, and a person's
   * display name is the label that says which one.
   */
  session: { table: 'users', column: 'display_name' },
} as const satisfies Record<AuditEntityType, { table: string; column: string }>;

type EntityType = keyof typeof ENTITY_TABLES;

/**
 * Data access for the audit log.
 *
 * The log is append-only, and read-only here: it is written by whichever
 * service performed the action, and this repository only reads it back.
 */
@Injectable()
export class AuditLogRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * A page of the log, newest first.
   */
  async list(
    user: AuthenticatedUser,
    filters: AuditFilters,
    limit: number,
    offset: number,
  ): Promise<
    Array<{
      id: string | number;
      actor_id: string | null;
      action: string;
      entity_type: string;
      entity_id: string | null;
      meta: Record<string, unknown>;
      created_at: Date;
      actor_name: string | null;
    }>
  > {
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('audit_log')
        .leftJoin('users', 'users.id', 'audit_log.actor_id')
        .select([
          'audit_log.id',
          'audit_log.actor_id',
          'audit_log.action',
          'audit_log.entity_type',
          'audit_log.entity_id',
          'audit_log.meta',
          'audit_log.created_at',
          'users.display_name as actor_name',
        ])
        .where(this.filterOn(filters))
        .orderBy('audit_log.created_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute(),
    );
  }

  /**
   * How many rows the filter matches.
   */
  async count(user: AuthenticatedUser, filters: AuditFilters): Promise<number> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('audit_log')
        .select((eb) => eb.fn.count('id').as('n'))
        .where(this.filterOn(filters))
        .execute(),
    );

    return Number(rows[0]?.n ?? 0);
  }

  /**
   * The same filter, applied to both the page and the count: the count
   * has to describe the same set of rows the page does.
   *
   * It is built as a Kysely expression rather than a helper that mutates
   * the query, so the two queries cannot drift apart.
   */
  private filterOn(filters: AuditFilters) {
    return (eb: ExpressionBuilder<any, any>) => {
      const conditions = [];

      if (filters.action) {
        conditions.push(eb('audit_log.action', '=', filters.action));
      }
      if (filters.actorId) {
        conditions.push(eb('audit_log.actor_id', '=', filters.actorId));
      }
      if (filters.entityType) {
        conditions.push(eb('audit_log.entity_type', '=', filters.entityType));
      }

      // No filter means no restriction, which is the same as a filter that
      // matches everything.
      return eb.and(conditions);
    };
  }

  /**
   * Resolve entity ids to a human label.
   *
   * One query for all the entity types rather than one per type: the
   * audit log mixes articles, clients, tags and users, and the ids are
   * not in any particular order, so a single union over the tables is
   * both simpler and quicker than four round trips.
   *
   * A row whose entity has since been deleted shows its id alone, which
   * is the honest answer.
   */
  async resolveLabels(
    user: AuthenticatedUser,
    rows: Array<{ entity_type: string; entity_id: string | null }>,
  ): Promise<Map<string, string>> {
    const labels = new Map<string, string>();

    const idsByType = new Map<EntityType, string[]>();
    for (const row of rows) {
      if (!row.entity_id) continue;
      const type = row.entity_type as EntityType;
      if (!(type in ENTITY_TABLES)) continue;

      const list = idsByType.get(type) ?? [];
      list.push(row.entity_id);
      idsByType.set(type, list);
    }

    if (idsByType.size === 0) return labels;

    const parts: RawBuilder<{ id: string; label: string }>[] = [];

    for (const [type, ids] of idsByType) {
      const { table, column } = ENTITY_TABLES[type];
      parts.push(
        sql`
          SELECT id::text AS id, ${sql.raw(column)} AS label
            FROM ${sql.raw(table)}
           WHERE id IN (${sql.join(ids.map((id) => sql`${id}::uuid`))})
        `,
      );
    }

    const result = await withUser(this.db, user.id, (trx) =>
      sql<{ id: string; label: string }>`${sql.join(parts, sql` UNION ALL `)}`.execute(trx),
    ).catch(() => ({ rows: [] as Array<{ id: string; label: string }> }));

    for (const row of result.rows) labels.set(row.id, row.label);
    return labels;
  }
}
