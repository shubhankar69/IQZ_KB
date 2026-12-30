import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp, undeleteStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `user_client_access` table.
 *
 * A grant is a pair (a user and a client), and the row also says where it
 * came from: `keycloak` for a group the identity provider reconciled,
 * `manual` for one an administrator made.
 *
 * The grant is *soft* deleted. A revoked grant is a fact about the past
 * as much as a fact about the present, and the row is what lets the
 * console tell a revoked grant from one that was never made.
 */
@Injectable()
export class ClientAccessRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * The grants, with the name of the client they point at.
   */
  async list(user: AuthenticatedUser): Promise<
    Array<{
      user_id: string;
      client_id: string;
      source: string;
      created_at: Date;
      client_name: string;
      client_slug: string;
    }>
  > {
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('user_client_access')
        .where('user_client_access.deleted_at', 'is', null)
        .innerJoin('clients', 'clients.id', 'user_client_access.client_id')
        .select([
          'user_client_access.user_id',
          'user_client_access.client_id',
          'user_client_access.source',
          'user_client_access.created_at',
          'clients.name as client_name',
          'clients.slug as client_slug',
        ])
        .orderBy('clients.name')
        .execute(),
    );
  }

  /**
   * One grant, and where it came from.
   */
  async findGrant(
    user: AuthenticatedUser,
    userId: string,
    clientId: string,
  ): Promise<{ source: string } | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('user_client_access')
        .where('user_client_access.deleted_at', 'is', null)
        .select(['source'])
        .where('user_id', '=', userId)
        .where('client_id', '=', clientId)
        .execute(),
    );

    return rows[0];
  }

  /**
   * Grant a client to a user.
   *
   * A grant that was revoked before is brought back rather than refused:
   * the row is still there, and it is the same grant.
   */
  async grant(
    user: AuthenticatedUser,
    userId: string,
    clientId: string,
  ): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('user_client_access')
        .values({
          user_id: userId,
          client_id: clientId,
          source: 'manual',
          ...createStamp(user.id),
        })
        .onConflict((oc) =>
          oc
            .columns(['user_id', 'client_id'])
            /**
             * The provenance is corrected along with the row.
             *
             * The primary key is `(user_id, client_id)`, so an existing
             * row keeps whatever source it had. A grant that came from a
             * Keycloak group and was revoked keeps `source = 'keycloak'`,
             * and an administrator granting that client by hand would
             * have revived it as a Keycloak grant. The reconciliation on
             * the next sign-in revokes every Keycloak grant whose group
             * is gone, so the administrator's manual grant was revoked
             * within the minute, by a rule that exists to revoke the
             * identity provider's grants.
             *
             * The source says who owns the grant, so the hand that made
             * it has the last word on it.
             */
            .doUpdateSet({ ...undeleteStamp(user.id), source: 'manual' }),
        )
        .execute(),
    );
  }

  /**
   * Revoke a grant.
   *
   * The row is kept, stamped, and hidden, so the revocation is on the record
   * rather than only the absence of the grant.
   */
  async revoke(user: AuthenticatedUser, userId: string, clientId: string): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('user_client_access')
        .set(deleteStamp(user.id))
        .where('user_id', '=', userId)
        .where('client_id', '=', clientId)
        .execute(),
    );
  }
}
