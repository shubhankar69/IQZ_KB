import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { AuditEntityType } from '../../shared';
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
  constructor(private readonly db: PrismaClient) {}

  /**
   * A page of the log, newest first.
   *
   * The log is for administrators only, so a reader who is not one is
   * given an empty page rather than the log. The rule is in the query
   * rather than in the route guard, because the route guard is one
   * caller and the rule is about the table.
   */
  async list(
    user: AuthenticatedUser,
    filters: AuditFilters,
    limit: number,
    offset: number,
  ): Promise<
    Array<{
      id: string | number | bigint;
      actor_id: string | null;
      action: string;
      entity_type: string;
      entity_id: string | null;
      meta: Record<string, unknown>;
      created_at: Date;
      actor_name: string | null;
    }>
  > {
    if (user.role !== 'admin') return [];

    return withUser(this.db, user.id, async (tx) => {
      const rows = await tx.audit_log.findMany({
        where: this.filterOn(filters),
        select: {
          id: true,
          actor_id: true,
          action: true,
          entity_type: true,
          entity_id: true,
          meta: true,
          created_at: true,
          /**
           * The name of the actor. The join the query used to make is the
           * one Prisma makes here, and the name is flattened back onto
           * the row so that the console reads the row the way it always
           * has.
           */
          users: { select: { display_name: true } },
        },
        orderBy: { created_at: 'desc' },
        take: limit,
        skip: offset,
      });

      return rows.map((row) => ({
        id: row.id,
        actor_id: row.actor_id,
        action: row.action,
        entity_type: row.entity_type,
        entity_id: row.entity_id,
        meta: (row.meta ?? {}) as Record<string, unknown>,
        created_at: row.created_at,
        actor_name: row.users?.display_name ?? null,
      }));
    });
  }

  /**
   * How many rows the filter matches.
   *
   * Zero for a reader who is not an administrator, for the same reason
   * the page is empty for one.
   */
  async count(user: AuthenticatedUser, filters: AuditFilters): Promise<number> {
    if (user.role !== 'admin') return 0;

    return withUser(this.db, user.id, (tx) =>
      tx.audit_log.count({ where: this.filterOn(filters) }),
    );
  }

  /**
   * The same filter, applied to both the page and the count: the count
   * has to describe the same set of rows the page does.
   *
   * It is built as a where clause rather than a helper that mutates the
   * query, so the two queries cannot drift apart.
   */
  private filterOn(filters: AuditFilters): Prisma.audit_logWhereInput {
    const where: Prisma.audit_logWhereInput = {};

    if (filters.action) {
      where.action = filters.action;
    }
    if (filters.actorId) {
      where.actor_id = filters.actorId;
    }
    if (filters.entityType) {
      where.entity_type = filters.entityType;
    }

    // No filter means no restriction, which is the same as a filter that
    // matches everything.
    return where;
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

    const parts: Prisma.Sql[] = [];

    for (const [type, ids] of idsByType) {
      const { table, column } = ENTITY_TABLES[type];

      /**
       * The table and the column are identifiers, and they come from the
       * allow-list above rather than from the caller, so they are
       * written as identifiers (quoted, so that they cannot be read as
       * anything else) and never as values.
       */
      parts.push(
        Prisma.sql`
          SELECT id::text AS id, ${Prisma.raw(`"${column}"`)} AS label
            FROM ${Prisma.raw(`"${table}"`)}
           WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        `,
      );
    }

    const result = await withUser(this.db, user.id, (tx) =>
      tx.$queryRaw<Array<{ id: string; label: string }>>`${Prisma.join(parts, ' UNION ALL ')}`,
    ).catch(() => [] as Array<{ id: string; label: string }>);

    for (const row of result) labels.set(row.id, row.label);
    return labels;
  }
}
