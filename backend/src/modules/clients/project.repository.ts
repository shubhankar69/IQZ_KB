import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { ProjectSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { articleScope, projectScope } from '../../db/visibility';
import { createStamp, deleteStamp, updateStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/** A project, as the console needs it: the row and its article count. */
type ProjectWithCount = ProjectSelect & {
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
 * Data access for the `projects` table.
 *
 * A project is a row and a count: the row says what it is, and the
 * count says how many articles are filed under it, which is what decides
 * whether it can be removed. Both are read here, in one query, because a
 * project that has no articles in the listing but has them in the
 * database is a refusal the console cannot explain.
 *
 * A project belongs to a client, so a project is visible when its client
 * is: everything for a curator, and the granted clients for everybody
 * else. The count is the count of the articles this reader may see.
 */
@Injectable()
export class ProjectRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The projects of one client.
   */
  async listForClient(user: AuthenticatedUser, clientId: string): Promise<ProjectSelect[]> {
    return withUser(this.db, user.id, (tx) =>
      tx.projects.findMany({
        where: { client_id: clientId, deleted_at: null, AND: [projectScope(user)] },
        orderBy: { name: 'asc' },
      }),
    );
  }

  /**
   * Every project, with the number of articles filed under each.
   */
  async listAll(
    user: AuthenticatedUser,
  ): Promise<ProjectWithCount[]> {
    return withUser(this.db, user.id, async (tx) => {
      const articles = await articleScope(tx, user);

      const rows = await tx.projects.findMany({
        where: { deleted_at: null, AND: [projectScope(user)] },
        orderBy: { name: 'asc' },
        include: {
          _count: {
            select: {
              articles: { where: { deleted_at: null, AND: [articles] } },
            },
          },
        },
      });

      return rows.map(({ _count, ...row }) => ({
        ...row,
        article_count: _count.articles,
      }));
    });
  }

  /**
   * One project, with the number of articles filed under it.
   */
  async findById(
    user: AuthenticatedUser,
    id: string,
  ): Promise<ProjectWithCount | undefined> {
    const row = await withUser(this.db, user.id, async (tx) => {
      const articles = await articleScope(tx, user);

      return tx.projects.findFirst({
        where: { deleted_at: null, id, AND: [projectScope(user)] },
        include: {
          _count: {
            select: {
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
      article_count: _count.articles,
    };
  }

  /**
   * The name of a project, for the audit record.
   */
  async findName(
    user: AuthenticatedUser,
    id: string,
  ): Promise<{ id: string; name: string } | undefined> {
    const row = await withUser(this.db, user.id, (tx) =>
      tx.projects.findFirst({
        where: { deleted_at: null, id, AND: [projectScope(user)] },
        select: { id: true, name: true },
      }),
    );

    return row ?? undefined;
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
    return withUser(this.db, user.id, (tx) =>
      tx.projects.create({
        data: { ...values, ...createStamp(user.id) },
      }),
    );
  }

  /**
   * The columns a project may be changed by.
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
      repo_url?: string | null;
      tech_stack?: string[];
      status?: string;
    },
  ): Promise<ProjectSelect | undefined> {
    /**
     * The patch, as Prisma's update input.
     *
     * The patch arrives as a bag of values because the service builds it
     * one field at a time from the request. Prisma names the same thing an
     * update input, and the two have the same shape once the stamp is on.
     */
    const data = { ...patch, ...updateStamp(user.id) } as unknown as Prisma.projectsUncheckedUpdateInput;

    try {
      return await withUser(this.db, user.id, (tx) =>
        tx.projects.update({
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
   * Delete a project.
   *
   * The row is kept, stamped, and hidden, so the removal is on the record
   * rather than only the absence of the row.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      tx.projects.updateMany({
        where: { id },
        data: deleteStamp(user.id),
      }),
    );
  }

  /**
   * How many articles are filed under this project.
   */
  async countArticles(user: AuthenticatedUser, projectId: string): Promise<number> {
    return withUser(this.db, user.id, async (tx) =>
      tx.articles.count({
        where: {
          project_id: projectId,
          deleted_at: null,
          AND: [await articleScope(tx, user)],
        },
      }),
    );
  }

  /**
   * Delete every project of a client.
   *
   * A project is part of what a client *is*, so a client that goes takes
   * its projects with it. Each is stamped and hidden rather than removed,
   * so the deletion is on the record.
   */
  async removeAllForClient(user: AuthenticatedUser, clientId: string): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      tx.projects.updateMany({
        where: { client_id: clientId },
        data: deleteStamp(user.id),
      }),
    );
  }
}
