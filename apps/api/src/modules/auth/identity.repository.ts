import { Inject, Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import type { Role } from '@iqz-kb/shared';
import type { Database, UserSelect } from '../../db/types';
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
  constructor(@Inject(IDENTITY_DB) private readonly db: Kysely<Database>) {}

  /**
   * The user row for an identity-provider subject.
   *
   * The row is read even when it has been deleted: the service has to
   * see that it was deleted in order to refuse the sign-in.
   */
  async findBySubject(subject: string): Promise<UserSelect | undefined> {
    const rows = await this.db
      .selectFrom('users')
      .selectAll()
      .where('keycloak_sub', '=', subject)
      .execute();

    return rows[0];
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
    await this.db
      .updateTable('users')
      .set({ ...values, ...createStamp(null) })
      .where('id', '=', id)
      .execute();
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
    const rows = await this.db
      .insertInto('users')
      .values({ ...values, is_active: true, ...createStamp(null) })
      .returning('id')
      .execute();

    return rows[0]!;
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
    return this.db
      .selectFrom('user_client_access')
      .select(['user_id', 'client_id', 'source', 'deleted_at'])
      .where('user_id', '=', userId)
      .execute();
  }

  /**
   * The clients with these slugs.
   */
  async clientIdsForSlugs(slugs: string[]): Promise<Array<{ id: string; slug: string }>> {
    if (slugs.length === 0) return [];

    return this.db
      .selectFrom('clients')
      .where('clients.deleted_at', 'is', null)
      .select(['id', 'slug'])
      .where('slug', 'in', slugs)
      .execute();
  }

  /**
   * Revoke a grant.
   *
   * The row is kept, stamped, and hidden, so the revocation is on the
   * record rather than only the absence of the grant.
   */
  async revokeGrant(userId: string, clientId: string): Promise<void> {
    await this.db
      .updateTable('user_client_access')
      .set(deleteStamp(null))
      .where('user_id', '=', userId)
      .where('client_id', '=', clientId)
      .execute();
  }

  /**
   * Grant a client from an identity-provider group.
   *
   * A grant that was revoked before is brought back rather than refused:
   * the row is still there, and it is the same grant.
   */
  async grantFromGroup(userId: string, clientId: string): Promise<void> {
    await this.db
      .insertInto('user_client_access')
      .values({
        user_id: userId,
        client_id: clientId,
        source: 'keycloak',
        ...createStamp(null),
      })
      .onConflict((oc) =>
        oc
          .columns(['user_id', 'client_id'])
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
           */
          .doUpdateSet({
            ...undeleteStamp(null),
            source: sql`case when user_client_access.source = 'manual' then 'manual' else 'keycloak' end`,
          }),
      )
      .execute();
  }

  /**
   * The clients a user holds grants for.
   */
  async grantedClientIds(userId: string): Promise<string[]> {
    const rows = await this.db
      .selectFrom('user_client_access')
      .where('user_client_access.deleted_at', 'is', null)
      .select('client_id')
      .where('user_id', '=', userId)
      .execute();

    return rows.map((row) => row.client_id);
  }
}
