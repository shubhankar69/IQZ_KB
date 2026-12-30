import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { AdminAccessService } from './admin-access.service';
import type { UserRepository } from './user.repository';
import type { ClientAccessRepository } from './client-access.repository';
import type { ClientRepository } from '../clients/client.repository';
import type { AuditService } from '../../db/audit.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Granting access to a client.
 *
 * The grant is a change of privilege, and the row that records it names
 * the user by id. The address is personal data that a record kept for
 * three years has no reason to carry.
 */

const admin = { id: 'admin-1', role: 'admin' } as unknown as AuthenticatedUser;

function build(options: { user?: unknown } = {}) {
  const users = {
    findById: vi.fn(async () =>
      options.user === undefined
        ? {
            id: 'user-2',
            email: 'someone@example.test',
            display_name: 'Someone',
          }
        : options.user,
    ),
  } as unknown as UserRepository;

  const clients = {
    findById: vi.fn(async () => ({ id: 'client-1', slug: 'acme', name: 'Acme' })),
  } as unknown as ClientRepository;

  const access = {
    grant: vi.fn(async () => {}),
    revoke: vi.fn(async () => {}),
    list: vi.fn(async () => []),
  } as unknown as ClientAccessRepository;

  const audit = {
    record: vi.fn(async () => {}),
    recordSafely: vi.fn(async () => true),
  } as unknown as AuditService;

  const service = new AdminAccessService(access, users, clients, audit);

  return { service, users, access, audit };
}

describe('granting access to a client', () => {
  it('records the grant', async () => {
    const { service, audit } = build();

    await service.grantAccess(admin, 'user-2', 'client-1');

    expect(audit.recordSafely).toHaveBeenCalledTimes(1);
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBe('access.grant');
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][3]).toBe('user-2');
  });

  /**
   * The rule: the user is identified by its id, and the address does not
   * reach a record.
   */
  it('does not put the address in the row', async () => {
    const { service, audit } = build();

    await service.grantAccess(admin, 'user-2', 'client-1');

    const meta = (audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][4] as Record<
      string,
      unknown
    >;

    expect(meta).not.toHaveProperty('email');
    expect(JSON.stringify(meta)).not.toContain('someone@example.test');
  });

  /**
   * The row is read to find out whether the user is there, not for what
   * it carries.
   */
  it('refuses a grant to a user that is not there', async () => {
    const { service, access } = build({ user: null });

    await expect(service.grantAccess(admin, 'user-2', 'client-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(access.grant).not.toHaveBeenCalled();
  });
});
