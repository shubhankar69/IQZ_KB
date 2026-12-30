import { describe, expect, it, vi } from 'vitest';
import { AdminUsersService } from './admin-users.service';
import type { UserRepository } from './user.repository';
import type { ClientAccessRepository } from './client-access.repository';
import type { AuditService } from '../../db/audit.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Changing a user.
 *
 * The row that records the change is kept for three years and cannot be
 * edited afterwards, so what it carries is a decision. It carries the id
 * of the user, which is what every other table refers to the user by, and
 * it does not carry the address, which is personal data that a record
 * has no reason to keep.
 */

const admin = { id: 'admin-1', role: 'admin' } as unknown as AuthenticatedUser;

/**
 * The user row, as the repository hands it over.
 */
function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-2',
    email: 'someone@example.test',
    display_name: 'Someone',
    role: 'developer',
    identity_role: 'developer',
    role_override: null,
    is_active: true,
    deleted_at: null,
    ...overrides,
  } as unknown as Awaited<ReturnType<UserRepository['findById']>>;
}

function build(row = userRow()) {
  const users = {
    findById: vi.fn(async () => row),
    update: vi.fn(async () => {}),
    activeAdminIds: vi.fn(async () => ['admin-1', 'admin-2']),
    list: vi.fn(async () => [
      {
        id: 'user-2',
        email: 'someone@example.test',
        display_name: 'Someone',
        role: 'developer',
        role_override: null,
        is_active: true,
        article_count: 0,
        verification_count: 0,
        created_at: new Date(),
      },
    ]),
  } as unknown as UserRepository;

  const access = {
    list: vi.fn(async () => []),
  } as unknown as ClientAccessRepository;

  const audit = {
    record: vi.fn(async () => {}),
    recordSafely: vi.fn(async () => true),
  } as unknown as AuditService;

  const service = new AdminUsersService(users, access, audit);

  return { service, users, audit };
}

/**
 * The meta of the row that was written.
 */
function meta(audit: AuditService): Record<string, unknown> {
  return (audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][4] as Record<
    string,
    unknown
  >;
}

describe('changing a user', () => {
  it('records the change', async () => {
    const { service, audit } = build();

    await service.updateUser(admin, 'user-2', { displayName: 'Someone Else' });

    expect(audit.recordSafely).toHaveBeenCalledTimes(1);
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBe('user.update');
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][3]).toBe('user-2');
  });

  /**
   * The rule: the user is identified by its id, and the address does not
   * reach a record.
   */
  it('does not put the address in the row', async () => {
    const { service, audit } = build();

    await service.updateUser(admin, 'user-2', { displayName: 'Someone Else' });

    expect(meta(audit)).not.toHaveProperty('email');
    expect(JSON.stringify(meta(audit))).not.toContain('someone@example.test');
  });

  it('names the fields that changed, not their values', async () => {
    const { service, audit } = build();

    await service.updateUser(admin, 'user-2', { displayName: 'Someone Else', isActive: false });

    expect(meta(audit)).toMatchObject({ changes: ['display_name', 'is_active'] });
    expect(JSON.stringify(meta(audit))).not.toContain('Someone Else');
  });

  it('records nothing when nothing changed', async () => {
    const { service, audit } = build();

    await service.updateUser(admin, 'user-2', {});

    expect(audit.recordSafely).not.toHaveBeenCalled();
  });
});
