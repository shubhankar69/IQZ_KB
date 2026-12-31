import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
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
  constructor(private readonly db: PrismaClient) {}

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
    return withUser(this.db, user.id, async (tx) => {
      const rows = await tx.user_client_access.findMany({
        where: { deleted_at: null },
        select: {
          user_id: true,
          client_id: true,
          source: true,
          created_at: true,
          /**
           * The client the grant points at. The join the query used to
           * make is the one Prisma makes here, and the name and the slug
           * are flattened back onto the grant so that the console reads
           * the row the way it always has.
           */
          clients: { select: { name: true, slug: true } },
        },
        orderBy: { clients: { name: 'asc' } },
      });

      /**
       * The grants whose client is readable.
       *
       * The relation is a second query, and it is subject to the read
       * rules of the reader, so a client this reader may not see comes
       * back as null while the grant that points at it still comes back.
       *
       * The query used to make the join itself, and a join drops the
       * row it cannot complete. So the grant of a client that is not
       * readable is not in the list, which is what the list meant: a
       * grant is a grant to a client, and a client that cannot be read
       * is not a client.
       */
      return rows
        .filter((row) => row.clients !== null)
        .map((row) => ({
          user_id: row.user_id,
          client_id: row.client_id,
          source: row.source,
          created_at: row.created_at,
          client_name: row.clients!.name,
          client_slug: row.clients!.slug,
        }));
    });
  }

  /**
   * One grant, and where it came from.
   */
  async findGrant(
    user: AuthenticatedUser,
    userId: string,
    clientId: string,
  ): Promise<{ source: string } | undefined> {
    const row = await withUser(this.db, user.id, (tx) =>
      tx.user_client_access.findFirst({
        where: { deleted_at: null, user_id: userId, client_id: clientId },
        select: { source: true },
      }),
    );

    return row ?? undefined;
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
    await withUser(this.db, user.id, (tx) =>
      tx.user_client_access.upsert({
        /**
         * The primary key is `(user_id, client_id)`, so the row is the
         * one that is found when the grant already exists.
         */
        where: { user_id_client_id: { user_id: userId, client_id: clientId } },
        create: {
          user_id: userId,
          client_id: clientId,
          source: 'manual',
          ...createStamp(user.id),
        },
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
        update: { ...undeleteStamp(user.id), source: 'manual' },
      }),
    );
  }

  /**
   * Revoke a grant.
   *
   * The row is kept, stamped, and hidden, so the revocation is on the record
   * rather than only the absence of the grant.
   */
  async revoke(user: AuthenticatedUser, userId: string, clientId: string): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      tx.user_client_access.updateMany({
        /**
         * The two columns and not the compound key.
         *
         * `updateMany` takes a filter rather than a unique key, and the
         * pair is unique anyway, so the filter matches at most one row.
         */
        where: { user_id: userId, client_id: clientId },
        data: deleteStamp(user.id),
      }),
    );
  }
}
