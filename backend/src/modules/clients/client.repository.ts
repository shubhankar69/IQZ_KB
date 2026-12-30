import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { ClientSelect, Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp, updateStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/** A client, as the console needs it: the row and its counts. */
type ClientRow = Pick<ClientSelect, 'id' | 'slug' | 'name' | 'description' | 'is_active'>;
type ClientWithCounts = ClientRow & {
  project_count: string | number | bigint | null;
  article_count: string | number | bigint | null;
};

/**
 * Data access for the `clients` table.
 *
 * The counts (how many projects and articles hang off a client) are read
 * here, in the same query as the client, because they are part of what a
 * client *is* to the console: a client with articles cannot be deleted,
 * and the console has to be able to say so before the attempt rather than
 * after the refusal.
 *
 * The repository knows about rows. What a client means, and who may
 * delete one, belongs to the service.
 */
@Injectable()
export class ClientRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * The clients, with their counts.
   */
  async list(
    user: AuthenticatedUser,
    options: { includeRetired: boolean },
  ): Promise<ClientWithCounts[]> {
    return withUser(this.db, user.id, (trx) => {
      let query = trx
        .selectFrom('clients')
        .where('clients.deleted_at', 'is', null)
        .select(['id', 'slug', 'name', 'description', 'is_active'])
        .select((eb) =>
          eb
            .selectFrom('projects')
            .select(eb.fn.countAll<string>().as('c'))
            .whereRef('projects.client_id', '=', 'clients.id')
            .where('projects.deleted_at', 'is', null)
            .as('project_count'),
        )
        .select((eb) =>
          eb
            .selectFrom('articles')
            .select(eb.fn.countAll<string>().as('c'))
            .whereRef('articles.client_id', '=', 'clients.id')
            .where('articles.deleted_at', 'is', null)
            .as('article_count'),
        )
        .orderBy('name');

      if (!options.includeRetired) {
        query = query.where('is_active', '=', true);
      }

      return query.execute();
    });
  }

  /**
   * One client, with its counts.
   */
  async findById(
    user: AuthenticatedUser,
    id: string,
  ): Promise<ClientWithCounts | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('clients')
        .where('clients.deleted_at', 'is', null)
        .select(['id', 'slug', 'name', 'description', 'is_active'])
        .select((eb) =>
          eb
            .selectFrom('projects')
            .select(eb.fn.countAll<string>().as('c'))
            .whereRef('projects.client_id', '=', 'clients.id')
            .where('projects.deleted_at', 'is', null)
            .as('project_count'),
        )
        .select((eb) =>
          eb
            .selectFrom('articles')
            .select(eb.fn.countAll<string>().as('c'))
            .whereRef('articles.client_id', '=', 'clients.id')
            .where('articles.deleted_at', 'is', null)
            .as('article_count'),
        )
        .where('id', '=', id)
        .execute(),
    );

    return rows[0];
  }

  /**
   * The name of a client, for the audit record.
   */
  async findName(
    user: AuthenticatedUser,
    id: string,
  ): Promise<{ id: string; name: string } | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('clients')
        .select(['id', 'name'])
        .where('clients.deleted_at', 'is', null)
        .where('id', '=', id)
        .execute(),
    );

    return rows[0];
  }

  async create(
    user: AuthenticatedUser,
    values: { slug: string; name: string; description: string; is_active: boolean },
  ): Promise<ClientSelect> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('clients')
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
  ): Promise<ClientSelect | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('clients')
        .set({ ...patch, ...updateStamp(user.id) })
        .where('id', '=', id)
        .returningAll()
        .execute(),
    );

    return rows[0];
  }

  /**
   * Delete a client.
   *
   * The row is kept, stamped, and hidden, so the removal is on the record
   * rather than only the absence of the row.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('clients')
        .set(deleteStamp(user.id))
        .where('id', '=', id)
        .execute(),
    );
  }

  /**
   * The clients that exist, by id.
   *
   * Used to check that a client is there before something is filed
   * under it.
   */
  async exists(user: AuthenticatedUser, id: string): Promise<boolean> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('clients')
        .select('id')
        .where('clients.deleted_at', 'is', null)
        .where('id', '=', id)
        .execute(),
    );

    return rows.length > 0;
  }

  /**
   * How many articles reach this client.
   *
   * Both cascade paths have to be counted. An article reaches this client
   * either directly, through `articles.client_id`, or through one of its
   * projects, and deleting the client deletes the projects, which
   * deletes those articles too. The service layer keeps the two in step,
   * but the database does not enforce it, so the guard counts both rather
   * than assuming.
   */
  async countArticles(user: AuthenticatedUser, clientId: string): Promise<number> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('articles')
        .where('articles.deleted_at', 'is', null)
        .leftJoin('projects', 'projects.id', 'articles.project_id')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where((eb) =>
          eb.or([eb('articles.client_id', '=', clientId), eb('projects.client_id', '=', clientId)]),
        )
        .execute(),
    );

    return Number(rows[0]?.n ?? 0);
  }

  /**
   * How many projects hang off this client.
   */
  async countProjects(user: AuthenticatedUser, clientId: string): Promise<number> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('projects')
        .where('projects.deleted_at', 'is', null)
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('client_id', '=', clientId)
        .execute(),
    );

    return Number(rows[0]?.n ?? 0);
  }
}
