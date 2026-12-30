import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { UserSelect } from '../../db/types';
import { asUser } from '../../db/types';
import { withUser } from '../../db/database';
import { updateStamp } from '../../db/audit-columns';
import type { Role } from '../../shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `users` table, through the application connection.
 *
 * The auth module reads and writes the same table through the *identity*
 * connection (the one that bypasses Row Level Security) because it has
 * to resolve who somebody is before it knows who they are. That is a
 * different connection and a different privilege, and it is deliberately
 * not this repository.
 */
@Injectable()
export class UserRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * Every user, with the activity the console shows beside them.
   *
   * The counts come from joins rather than a query per user: with a few
   * hundred users, the per-user approach is hundreds of round trips for a
   * table the console renders in one go. Prisma counts the related rows
   * alongside the users themselves, so the console still renders the
   * table in one go.
   */
  async list(user: AuthenticatedUser): Promise<
    Array<
      Pick<
        UserSelect,
        | 'id'
        | 'email'
        | 'display_name'
        | 'role_override'
        | 'is_active'
        | 'created_at'
      > & {
        /**
         * The role in force.
         *
         * The column is plain text with a check constraint rather than
         * an enum, so the database hands it back as a string. The
         * constraint says which strings it may be, and those are the
         * roles the application knows.
         */
        role: Role;
        article_count: string | number | bigint | null;
        verification_count: string | number | bigint | null;
      }
    >
  > {
    return withUser(this.db, user.id, async (tx) => {
      const rows = await tx.users.findMany({
        where: { deleted_at: null },
        select: {
          id: true,
          email: true,
          display_name: true,
          role: true,
          role_override: true,
          is_active: true,
          created_at: true,
          /**
           * The two counts, as the counts of the rows that belong to the
           * user. The relation names are the ones the schema carries,
           * because the schema names a relation after the table and the
           * column it points at.
           */
          _count: {
            select: {
              articles_articles_created_byTousers: true,
              verifications_verifications_created_byTousers: true,
            },
          },
        },
        orderBy: { display_name: 'asc' },
      });

      return rows.map((row) => ({
        id: row.id,
        email: row.email,
        display_name: row.display_name,
        role: row.role as Role,
        role_override: row.role_override as Role | null,
        is_active: row.is_active,
        created_at: row.created_at,
        article_count: row._count.articles_articles_created_byTousers,
        verification_count: row._count.verifications_verifications_created_byTousers,
      }));
    });
  }

  async findById(user: AuthenticatedUser, id: string): Promise<UserSelect | undefined> {
    const row = await withUser(this.db, user.id, (tx) =>
      tx.users.findFirst({
        where: { deleted_at: null, id },
      }),
    );

    return row ? asUser(row) : undefined;
  }

  /**
   * The active administrators.
   *
   * The count is what protects the organisation from locking itself out
   * of its own knowledge base: the last active administrator cannot be
   * demoted or deactivated.
   */
  async activeAdminIds(user: AuthenticatedUser): Promise<string[]> {
    const rows = await withUser(this.db, user.id, (tx) =>
      tx.users.findMany({
        where: { deleted_at: null, role: 'admin', is_active: true },
        select: { id: true },
      }),
    );

    return rows.map((row) => row.id);
  }

  /**
   * The columns an administrator may change.
   *
   * The list is the point. Prisma's unchecked update input accepts every
   * column of the table, the primary key among them, so a patch that
   * carried an `id` would rewrite the row's identity and leave every
   * table that refers to it pointing at a user that is not there.
   *
   * The caller builds the patch from named fields, so this is the belt
   * to that pair of braces.
   */
  async update(
    user: AuthenticatedUser,
    id: string,
    patch: {
      display_name?: string;
      is_active?: boolean;
      role?: Role;
      role_override?: Role | null;
    },
  ): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      tx.users.updateMany({
        where: { id },
        data: { ...patch, ...updateStamp(user.id) } as Prisma.usersUncheckedUpdateInput,
      }),
    );
  }
}
