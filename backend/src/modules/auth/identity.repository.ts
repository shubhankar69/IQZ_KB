import { Inject, Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { Role } from '../../shared';
import type { UserSelect } from '../../db/types';
import { asUser } from '../../db/types';
import { createStamp, deleteStamp, undeleteStamp } from '../../db/audit-columns';
import { IDENTITY_DB } from '../../db/tokens';

/**
 * Data access through the *identity* connection.
 *
 * This is the one repository that does not go through the application
 * role. Resolving a principal means reading and provisioning the user row
 * *before* the application knows who the user is, and the Row Level
 * Security policies on `users` deliberately block exactly that. The
 * `iqz_identity` role carries `BYPASSRLS` and is granted on the three
 * identity tables and nothing else, so it can read the user row and
 * nothing more.
 *
 * The rule is the same as everywhere else: the rows are read and written
 * here, and the policy (who may sign in, what their grants are) lives
 * in the service above.
 */
@Injectable()
export class IdentityRepository {
  constructor(@Inject(IDENTITY_DB) private readonly db: PrismaClient) {}

  /**
   * The user row for an identity-provider subject.
   *
   * The row is read even when it has been deleted: the service has to
   * see that it was deleted in order to refuse the sign-in.
   */
  async findBySubject(subject: string): Promise<UserSelect | undefined> {
    const row = await this.db.users.findFirst({ where: { keycloak_sub: subject } });

    return row ? asUser(row) : undefined;
  }

  /**
   * Record what the identity provider asserted.
   *
   * The token drove this, not a person: the identity provider is the
   * author of the change and it has no user id.
   */
  async updateFromToken(
    id: string,
    values: { email: string; display_name: string; role: Role; identity_role: Role },
  ): Promise<void> {
    const data: Prisma.usersUncheckedUpdateInput = { ...values, ...createStamp(null) };

    /**
     * `updateMany` and not `update`.
     *
     * Prisma compiles `update` to `UPDATE ... RETURNING <every column>`,
     * and Postgres applies the table's SELECT policy to what a RETURNING
     * gives back. A row the caller may not read therefore returns
     * nothing, which Prisma turns into a P2025, which is not an
     * `HttpException` and so is answered with a 500.
     *
     * `updateMany` is the statement without the RETURNING. It affects the
     * rows it matches and reports how many, and it does not fail when
     * that number is zero. This is what the write was before the port.
     */
    await this.db.users.updateMany({ where: { id }, data });
  }

  /**
   * Write down a user the identity provider asserted.
   *
   * Nobody created this row: the identity provider asserted it, and the
   * application wrote it down.
   */
  async provision(values: {
    keycloak_sub: string;
    email: string;
    display_name: string;
    role: Role;
    identity_role: Role;
  }): Promise<{ id: string }> {
    const row = await this.db.users.create({
      data: {
        ...values,
        is_active: true,
        ...createStamp(null),
      },
      select: { id: true },
    });

    return row;
  }

  /**
   * The grants a user holds, revoked ones included.
   *
   * The revoked ones are read on purpose: a grant that was revoked is
   * still a row, and the reconciliation has to be able to see it to bring
   * it back when the group returns.
   */
  async grantsFor(userId: string): Promise<
    Array<{ user_id: string; client_id: string; source: string; deleted_at: Date | null }>
  > {
    return this.db.user_client_access.findMany({
      where: { user_id: userId },
      select: { user_id: true, client_id: true, source: true, deleted_at: true },
    });
  }

  /**
   * The clients with these slugs.
   */
  async clientIdsForSlugs(slugs: string[]): Promise<Array<{ id: string; slug: string }>> {
    if (slugs.length === 0) return [];

    return this.db.clients.findMany({
      where: { deleted_at: null, slug: { in: slugs } },
      select: { id: true, slug: true },
    });
  }

  /**
   * Revoke a grant.
   *
   * The row is kept, stamped, and hidden, so the revocation is on the
   * record rather than only the absence of the grant.
   */
  async revokeGrant(userId: string, clientId: string): Promise<void> {
    const data: Prisma.user_client_accessUncheckedUpdateManyInput = deleteStamp(null);

    await this.db.user_client_access.updateMany({
      where: { user_id: userId, client_id: clientId },
      data,
    });
  }

  /**
   * Grant a client from an identity-provider group.
   *
   * A grant that was revoked before is brought back rather than refused:
   * the row is still there, and it is the same grant.
   *
   * The write is raw SQL, because the one thing it does cannot be said
   * any other way: the new value of `source` is a function of the row's
   * old value. Prisma's `upsert` writes a value it is given and
   * `createMany` writes no value at all, so neither can say "keep it if
   * it was made by hand, and make it a group grant otherwise".
   */
  async grantFromGroup(userId: string, clientId: string): Promise<void> {
    const stamp = createStamp(null);
    const revived = undeleteStamp(null);

    /**
     * The provenance is corrected along with the row, but only
     * downwards.
     *
     * The primary key is `(user_id, 'client_id')`, so an existing
     * row keeps whatever source it had, and the two ways a grant
     * can exist for the same pair have to be told apart:
     *
     *   - A grant an administrator made by hand and then revoked
     *     keeps `source = 'manual'`. Reviving it as a Keycloak
     *     grant would hand it to the reconciliation, which revokes
     *     every Keycloak grant whose group is gone. The user would
     *     lose the client the moment they left the group, under a
     *     rule that exists to revoke the identity provider's
     *     grants.
     *
     *   - A grant that came from a group and was revoked keeps
     *     `source = 'keycloak'`, and reviving it must make it a
     *     Keycloak grant again. Leaving it `manual` would give the
     *     user the client for good, because the reconciliation
     *     never revokes a manual grant.
     *
     * So the rule is: a manual grant stays manual, and anything
     * else becomes a group grant.
     *
     * The name of the table in the `CASE` is what makes it read the
     * row that is already there rather than the row being written.
     */
    await this.db.$executeRaw`
      INSERT INTO user_client_access
        (user_id, client_id, source, created_at, created_by, updated_at, updated_by)
      VALUES
        (${userId}::uuid, ${clientId}::uuid, 'keycloak', ${stamp.created_at}, NULL, ${stamp.updated_at}, NULL)
      ON CONFLICT (user_id, client_id) DO UPDATE SET
        deleted_at = NULL,
        deleted_by = NULL,
        updated_at = ${revived.updated_at},
        updated_by = NULL,
        source = CASE
          WHEN user_client_access.source = 'manual' THEN 'manual'
          ELSE 'keycloak'
        END
    `;
  }

  /**
   * The clients a user holds grants for.
   */
  async grantedClientIds(userId: string): Promise<string[]> {
    const rows = await this.db.user_client_access.findMany({
      where: { user_id: userId, deleted_at: null },
      select: { client_id: true },
    });

    return rows.map((row) => row.client_id);
  }
}
