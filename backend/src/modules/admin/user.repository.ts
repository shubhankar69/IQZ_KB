import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { Database, UserSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { updateStamp } from '../../db/audit-columns';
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
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * Every user, with the activity the console shows beside them.
   *
   * The counts come from joins rather than a query per user: with a few
   * hundred users, the per-user approach is hundreds of round trips for a
   * table the console renders in one go.
   */
  async list(user: AuthenticatedUser): Promise<
    Array<
      Pick<
        UserSelect,
        | 'id'
        | 'email'
        | 'display_name'
        | 'role'
        | 'role_override'
        | 'is_active'
        | 'created_at'
      > & {
        article_count: string | number | bigint | null;
        verification_count: string | number | bigint | null;
      }
    >
  > {
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('users')
        .where('users.deleted_at', 'is', null)
        .leftJoin('articles', 'articles.created_by', 'users.id')
        .leftJoin('verifications', 'verifications.created_by', 'users.id')
        .select([
          'users.id',
          'users.email',
          'users.display_name',
          'users.role',
          'users.role_override',
          'users.is_active',
          'users.created_at',
        ])
        .select((eb) => eb.fn.count('articles.id').distinct().as('article_count'))
        .select((eb) => eb.fn.count('verifications.id').distinct().as('verification_count'))
        .groupBy([
          'users.id',
          'users.email',
          'users.display_name',
          'users.role',
          'users.role_override',
          'users.is_active',
          'users.created_at',
        ])
        .orderBy('users.display_name')
        .execute(),
    );
  }

  async findById(user: AuthenticatedUser, id: string): Promise<UserSelect | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('users')
        .where('users.deleted_at', 'is', null)
        .selectAll()
        .where('id', '=', id)
        .execute(),
    );

    return rows[0];
  }

  /**
   * The active administrators.
   *
   * The count is what protects the organisation from locking itself out
   * of its own knowledge base: the last active administrator cannot be
   * demoted or deactivated.
   */
  async activeAdminIds(user: AuthenticatedUser): Promise<string[]> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('users')
        .where('users.deleted_at', 'is', null)
        .select('id')
        .where('role', '=', 'admin')
        .where('is_active', '=', true)
        .execute(),
    );

    return rows.map((row) => row.id);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    patch: Record<string, unknown>,
  ): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('users')
        .set({ ...patch, ...updateStamp(user.id) })
        .where('id', '=', id)
        .execute(),
    );
  }
}
