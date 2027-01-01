import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { canCurate, type ClientAccessGrant } from '../../shared';
import { AuditService } from '../../db/audit.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ClientAccessRepository } from './client-access.repository';
import { UserRepository } from './user.repository';
import { ClientRepository } from '../clients/client.repository';

/**
 * Who may see which client.
 *
 * Grants come from two places. A `keycloak` grant is reconciled from the
 * identity provider's groups on every sign-in, so it cannot be revoked
 * here: removing the group membership is what revokes it. A `manual`
 * grant is the administrator's, and survives the reconciliation.
 *
 * The service owns the policy; the repositories own the rows.
 */
@Injectable()
export class AdminAccessService {
  constructor(
    private readonly access: ClientAccessRepository,
    private readonly users: UserRepository,
    private readonly clients: ClientRepository,
    private readonly audit: AuditService,
  ) {}

  async listAccess(user: AuthenticatedUser): Promise<ClientAccessGrant[]> {
    const rows = await this.access.list(user);

    return rows.map((row) => ({
      userId: row.user_id,
      clientId: row.client_id,
      clientName: row.client_name,
      clientSlug: row.client_slug,
      source: row.source as ClientAccessGrant['source'],
      createdAt: row.created_at.toISOString(),
    }));
  }

  /**
   * Grant a user access to a client.
   *
   * Manual grants survive the reconciliation that runs on every sign-in,
   * which is what makes them useful for a one-off access need.
   */
  async grantAccess(
    user: AuthenticatedUser,
    userId: string,
    clientId: string,
  ): Promise<ClientAccessGrant[]> {
    /**
     * The user has to exist.
     *
     * The row is read for that, not for what it carries: the grant is
     * about a user, and the row names the user by id, which is what
     * every other table refers to it by. The address is personal data
     * that the record has no reason to keep, and the console resolves
     * the label from the user row anyway.
     */
    const target = await this.users.findById(user, userId);
    if (!target) throw new NotFoundException('User not found');

    /**
     * A curator reads every client and project already.
     *
     * A grant would say nothing about what this person may see, so it
     * is refused rather than written down and then ignored. The role is
     * what changes it: pin this person to a developer and grant the
     * client then.
     */
    if (canCurate(target.role)) {
      throw new BadRequestException(
        'A curator reads every client and project, so there is nothing to grant. ' +
          "Change the role first if this person is to read a particular client's articles.",
      );
    }

    const client = await this.clients.findById(user, clientId);
    if (!client) throw new NotFoundException('Client not found');

    await this.access.grant(user, userId, clientId);

    await this.audit.recordSafely(user.id, 'access.grant', 'user', userId, {
      client: client.name,
    });

    return this.listAccess(user);
  }

  /**
   * Revoke a manual grant.
   *
   * Grants that came from a Keycloak group cannot be revoked here: the
   * reconciliation on the next sign-in puts them straight back. The group
   * membership is what has to change.
   */
  async revokeAccess(
    user: AuthenticatedUser,
    userId: string,
    clientId: string,
  ): Promise<ClientAccessGrant[]> {
    const existing = await this.access.findGrant(user, userId, clientId);
    if (!existing) throw new NotFoundException('Grant not found');

    if (existing.source === 'keycloak') {
      throw new BadRequestException(
        'This grant comes from a Keycloak group and is reconciled on every sign-in. ' +
          'Remove the group membership in Keycloak to revoke it.',
      );
    }

    await this.access.revoke(user, userId, clientId);

    await this.audit.recordSafely(user.id, 'access.revoke', 'user', userId, { clientId });

    return this.listAccess(user);
  }
}
