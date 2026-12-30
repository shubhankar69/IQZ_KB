import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { AdminUser } from '../../shared';
import { AuditService } from '../../db/audit.service';
import type { UserPatchDto } from './admin.dto';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ClientAccessRepository } from './client-access.repository';
import { UserRepository } from './user.repository';

/**
 * The users the administrator can see and change.
 *
 * One responsibility: the people. Their access to clients lives in
 * `AdminAccessService`, and the record of what happened to them lives in
 * the audit log.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly users: UserRepository,
    private readonly access: ClientAccessRepository,
    private readonly audit: AuditService,
  ) {}

  /**
   * Every user, with the access and activity the console needs.
   *
   * The counts come from joins rather than a query per user: with a few
   * hundred users, the per-user approach is hundreds of round trips for a
   * table the console renders in one go.
   */
  async listUsers(user: AuthenticatedUser): Promise<AdminUser[]> {
    const rows = await this.users.list(user);

    const grants = await this.access.list(user);

    const clientIdsByUser = new Map<string, string[]>();
    for (const grant of grants) {
      const list = clientIdsByUser.get(grant.user_id) ?? [];
      list.push(grant.client_id);
      clientIdsByUser.set(grant.user_id, list);
    }

    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      roleOverridden: row.role_override !== null,
      isActive: row.is_active,
      clientIds: clientIdsByUser.get(row.id) ?? [],
      articleCount: Number(row.article_count ?? 0),
      verificationCount: Number(row.verification_count ?? 0),
      createdAt: row.created_at.toISOString(),
    }));
  }

  /**
   * One user.
   *
   * The same shape the list returns, so a caller that already understands
   * the list does not have to learn a second one.
   */
  async getUser(user: AuthenticatedUser, id: string): Promise<AdminUser> {
    const all = await this.listUsers(user);
    const found = all.find((row) => row.id === id);
    if (!found) throw new NotFoundException('User not found');
    return found;
  }

  /**
   * Change a user.
   *
   * Two rules protect against locking the organisation out of its own
   * knowledge base: an administrator cannot change their own role or
   * deactivate themselves, and the last active administrator cannot be
   * demoted or deactivated at all.
   */
  async updateUser(
    user: AuthenticatedUser,
    id: string,
    patch: UserPatchDto,
  ): Promise<AdminUser> {
    const row = await this.users.findById(user, id);
    if (!row) throw new NotFoundException('User not found');

    /**
     * The role this user will have once the change is applied.
     *
     * Worked out before anything is checked, because every rule below is
     * about the *result* rather than the shape of the request. That
     * distinction matters: unpinning a role is expressed as `role: null`,
     * which looks like "no change" but is not: it hands the role back to
     * the identity provider, and for an administrator whose role was
     * pinned, that is a demotion.
     */
    const resultingRole =
      patch.role === undefined
        ? row.role
        : patch.role === null
          ? (row.identity_role ?? 'viewer')
          : patch.role;

    if (id === user.id) {
      if (patch.isActive === false) {
        throw new BadRequestException('You cannot deactivate your own account.');
      }
      if (resultingRole !== row.role) {
        throw new BadRequestException(
          'You cannot change your own role. Ask another administrator to do it.',
        );
      }
    }

    /**
     * A demotion is the administrator losing the administrator role, by
     * whichever route: pinned to a lower role, or unpinned back to a role
     * the identity provider holds that is not `admin`.
     */
    const demoting = row.role === 'admin' && resultingRole !== 'admin';
    const deactivating = patch.isActive === false && row.is_active;

    if (demoting || deactivating) {
      const admins = await this.users.activeAdminIds(user);
      const remaining = admins.filter((adminId) => adminId !== id);
      if (remaining.length === 0) {
        throw new BadRequestException(
          'This is the last active administrator. Promote someone else first.',
        );
      }
    }

    const update: Parameters<UserRepository['update']>[2] = {};

    if (patch.displayName !== undefined) {
      update.display_name = patch.displayName;
    }

    if (patch.isActive !== undefined) {
      update.is_active = patch.isActive;
    }

    if (patch.role !== undefined) {
      if (patch.role === null) {
        // Hand the role back to the identity provider.
        update.role_override = null;
        update.role = resultingRole;
      } else {
        update.role_override = patch.role;
        update.role = patch.role;
      }
    }

    if (Object.keys(update).length > 0) {
      await this.users.update(user, id, update);

      /**
       * The row.
       *
       * The address is not in it. The user is named by the id, which is
       * what every other table refers to it by, and the address is
       * personal data that a record kept for three years has no reason
       * to carry. The console resolves the label from the user row.
       *
       * What changed is named by the field names, not by the values: a
       * record that carried the values would carry the display name and
       * whatever else was written.
       */
      await this.audit.recordSafely(user.id, 'user.update', 'user', id, {
        changes: Object.keys(update),
        role: patch.role === undefined ? undefined : patch.role,
        isActive: patch.isActive,
      });
    }

    const users = await this.listUsers(user);
    const updated = users.find((u) => u.id === id);
    if (!updated) throw new NotFoundException('User not found');
    return updated;
  }
}
