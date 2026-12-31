import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { ClientSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { articleScope, clientScope, projectScope } from '../../db/visibility';
import { createStamp, deleteStamp, updateStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/** A client, as the console needs it: the row and its counts. */
type ClientRow = Pick<ClientSelect, 'id' | 'slug' | 'name' | 'description' | 'is_active'>;
type ClientWithCounts = ClientRow & {
  project_count: string | number | bigint | null;
  article_count: string | number | bigint | null;
};

/**
 * Whether the database refused the write because the row was not there.
 *
 * Prisma answers an update that matched no row with `P2025`, where Kysely
 * answered with an empty list. The service above reads that empty list as
 * "not found", so the code is read the same way here.
 */
function isRecordNotFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}

/**
 * Data access for the `clients` table.
 *
 * The counts (how many projects and articles hang off a client) are read
 * here, in the same query as the client, because they are part of what a
 * client *is* to the console: a client with articles cannot be deleted,
 * and the console has to be able to say so before the attempt rather than
 * after the refusal.
 *
 * The counts are the counts this reader may see. A client with articles
 * the reader cannot read holds fewer articles for them, and a count that
 * disagreed with the listing would be a number about a client that is not
 * there.
 *
 * The repository knows about rows. What a client means, and who may
 * delete one, belongs to the service.
 */
@Injectable()
export class ClientRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The clients, with their counts.
   */
  async list(
    user: AuthenticatedUser,
    options: { includeRetired: boolean },
  ): Promise<ClientWithCounts[]> {
    return withUser(this.db, user.id, async (tx) => {
      /**
       * The articles this reader may see.
       *
       * The count is a relation count, so it is filtered by the rule
       * rather than by the policies: a count that included an article
       * the reader cannot open would be a count of nothing.
       */
      const articles = await articleScope(tx, user);

      const rows = await tx.clients.findMany({
        where: {
          ...(options.includeRetired
            ? { deleted_at: null }
            : { deleted_at: null, is_active: true }),
          AND: [clientScope(user)],
        },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          slug: true,
          name: true,
          description: true,
          is_active: true,
          _count: {
            select: {
              projects: { where: { deleted_at: null } },
              articles: { where: { deleted_at: null, AND: [articles] } },
            },
          },
        },
      });

      return rows.map(({ _count, ...row }) => ({
        ...row,
        project_count: _count.projects,
        article_count: _count.articles,
      }));
    });
  }

  /**
   * One client, with its counts.
   */
  async findById(
    user: AuthenticatedUser,
    id: string,
  ): Promise<ClientWithCounts | undefined> {
    const row = await withUser(this.db, user.id, async (tx) => {
      const articles = await articleScope(tx, user);

      return tx.clients.findFirst({
        where: { deleted_at: null, id, AND: [clientScope(user)] },
        select: {
          id: true,
          slug: true,
          name: true,
          description: true,
          is_active: true,
          _count: {
            select: {
              projects: { where: { deleted_at: null } },
              articles: { where: { deleted_at: null, AND: [articles] } },
            },
          },
        },
      });
    });

    if (!row) return undefined;

    const { _count, ...rest } = row;

    return {
      ...rest,
      project_count: _count.projects,
      article_count: _count.articles,
    };
  }

  /**
   * The name of a client, for the audit record.
   */
  async findName(
    user: AuthenticatedUser,
    id: string,
  ): Promise<{ id: string; name: string } | undefined> {
    const row = await withUser(this.db, user.id, (tx) =>
      tx.clients.findFirst({
        where: { deleted_at: null, id, AND: [clientScope(user)] },
        select: { id: true, name: true },
      }),
    );

    return row ?? undefined;
  }

  async create(
    user: AuthenticatedUser,
    values: { slug: string; name: string; description: string; is_active: boolean },
  ): Promise<ClientSelect> {
    return withUser(this.db, user.id, (tx) =>
      tx.clients.create({
        data: { ...values, ...createStamp(user.id) },
      }),
    );
  }

  /**
   * The columns a client may be changed by.
   *
   * Prisma's unchecked update input accepts every column of the table,
   * the primary key among them, so a patch that carried an `id` would
   * rewrite the row's identity. The caller builds the patch from named
   * fields, so this is the belt to that pair of braces.
   */
  async update(
    user: AuthenticatedUser,
    id: string,
    patch: {
      name?: string;
      description?: string;
      is_active?: boolean;
    },
  ): Promise<ClientSelect | undefined> {
    /**
     * The patch, as Prisma's update input.
     *
     * The patch arrives as a bag of values because the service builds it
     * one field at a time from the request. Prisma names the same thing an
     * update input, and the two have the same shape once the stamp is on.
     */
    const data = { ...patch, ...updateStamp(user.id) } as unknown as Prisma.clientsUncheckedUpdateInput;

    try {
      return await withUser(this.db, user.id, (tx) =>
        tx.clients.update({
          where: { id },
          data,
        }),
      );
    } catch (error) {
      if (isRecordNotFound(error)) return undefined;

      throw error;
    }
  }

  /**
   * Delete a client.
   *
   * The row is kept, stamped, and hidden, so the removal is on the record
   * rather than only the absence of the row.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      tx.clients.updateMany({
        where: { id },
        data: deleteStamp(user.id),
      }),
    );
  }

  /**
   * The clients that exist, by id.
   *
   * Used to check that a client is there before something is filed
   * under it.
   */
  async exists(user: AuthenticatedUser, id: string): Promise<boolean> {
    const row = await withUser(this.db, user.id, (tx) =>
      tx.clients.findFirst({
        where: { deleted_at: null, id, AND: [clientScope(user)] },
        select: { id: true },
      }),
    );

    return row !== null;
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
    return withUser(this.db, user.id, async (tx) =>
      tx.articles.count({
        where: {
          deleted_at: null,
          OR: [{ client_id: clientId }, { projects: { client_id: clientId } }],
          AND: [await articleScope(tx, user)],
        },
      }),
    );
  }

  /**
   * How many projects hang off this client.
   */
  async countProjects(user: AuthenticatedUser, clientId: string): Promise<number> {
    return withUser(this.db, user.id, (tx) =>
      tx.projects.count({
        where: { client_id: clientId, deleted_at: null, AND: [projectScope(user)] },
      }),
    );
  }
}
