import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { Database, ProjectSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp, updateStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/** A project, as the console needs it: the row and its article count. */
type ProjectWithCount = ProjectSelect & {
  article_count: string | number | bigint | null;
};

/**
 * Data access for the `projects` table.
 *
 * A project is a row and a count: the row says what it is, and the
 * count says how many articles are filed under it, which is what decides
 * whether it can be removed. Both are read here, in one query, because a
 * project that has no articles in the listing but has them in the
 * database is a refusal the console cannot explain.
 */
@Injectable()
export class ProjectRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * The projects of one client.
   */
  async listForClient(user: AuthenticatedUser, clientId: string): Promise<ProjectSelect[]> {
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('projects')
        .where('projects.deleted_at', 'is', null)
        .selectAll()
        .where('client_id', '=', clientId)
        .orderBy('name')
        .execute(),
    );
  }

  /**
   * Every project, with the number of articles filed under each.
   */
  async listAll(
    user: AuthenticatedUser,
  ): Promise<ProjectWithCount[]> {
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('projects')
        .where('projects.deleted_at', 'is', null)
        .selectAll()
        .select((eb) =>
          eb
            .selectFrom('articles')
            .where('articles.deleted_at', 'is', null)
            .select(eb.fn.countAll<string>().as('c'))
            .whereRef('articles.project_id', '=', 'projects.id')
            .as('article_count'),
        )
        .orderBy('name')
        .execute(),
    );
  }

  /**
   * One project, with the number of articles filed under it.
   */
  async findById(
    user: AuthenticatedUser,
    id: string,
  ): Promise<ProjectWithCount | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('projects')
        .where('projects.deleted_at', 'is', null)
        .selectAll()
        .select((eb) =>
          eb
            .selectFrom('articles')
            .where('articles.deleted_at', 'is', null)
            .select(eb.fn.countAll<string>().as('c'))
            .whereRef('articles.project_id', '=', 'projects.id')
            .as('article_count'),
        )
        .where('id', '=', id)
        .execute(),
    );

    return rows[0];
  }

  /**
   * The name of a project, for the audit record.
   */
  async findName(
    user: AuthenticatedUser,
    id: string,
  ): Promise<{ id: string; name: string } | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('projects')
        .select(['id', 'name'])
        .where('projects.deleted_at', 'is', null)
        .where('id', '=', id)
        .execute(),
    );

    return rows[0];
  }

  async create(
    user: AuthenticatedUser,
    values: {
      client_id: string;
      slug: string;
      name: string;
      description: string;
      repo_url: string | null;
      tech_stack: string[];
      status: string;
    },
  ): Promise<ProjectSelect> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('projects')
        .values({ ...values, ...createStamp(user.id) })
        .returningAll()
        .execute(),
    );

    return rows[0]!;
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    patch: Record<string, unknown>,
  ): Promise<ProjectSelect | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('projects')
        .set({ ...patch, ...updateStamp(user.id) })
        .where('id', '=', id)
        .returningAll()
        .execute(),
    );

    return rows[0];
  }

  /**
   * Delete a project.
   *
   * The row is kept, stamped, and hidden, so the removal is on the record
   * rather than only the absence of the row.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('projects')
        .set(deleteStamp(user.id))
        .where('id', '=', id)
        .execute(),
    );
  }

  /**
   * How many articles are filed under this project.
   */
  async countArticles(user: AuthenticatedUser, projectId: string): Promise<number> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('articles')
        .where('articles.deleted_at', 'is', null)
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('project_id', '=', projectId)
        .execute(),
    );

    return Number(rows[0]?.n ?? 0);
  }

  /**
   * Delete every project of a client.
   *
   * A project is part of what a client *is*, so a client that goes takes
   * its projects with it. Each is stamped and hidden rather than removed,
   * so the deletion is on the record.
   */
  async removeAllForClient(user: AuthenticatedUser, clientId: string): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('projects')
        .set(deleteStamp(user.id))
        .where('client_id', '=', clientId)
        .execute(),
    );
  }
}
