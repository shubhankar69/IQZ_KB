import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import type { IdentityRepository } from './identity.repository';
import type { JwtVerifierService } from './jwt-verifier.service';
import type { AuditService } from '../../db/audit.service';
import type { PinoLogger } from 'nestjs-pino';
import type { Role } from '@iqz-kb/shared';

/**
 * The reconciliation.
 *
 * The reconciliation is where a user's access to a client is granted and
 * revoked, and where their role is written. It runs on every token
 * resolution, so it is also where a privilege change could go unrecorded
 * and be missed entirely.
 *
 * The rows it writes are the point of these tests: an audit log that
 * cannot answer who gained access to a client is not evidence.
 */

/**
 * A user row, as the identity repository hands it over.
 */
function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    keycloak_sub: 'sub-1',
    email: 'someone@example.test',
    display_name: 'Someone',
    role: 'viewer' as Role,
    identity_role: 'viewer' as Role,
    role_override: null,
    is_active: true,
    deleted_at: null,
    ...overrides,
  } as unknown as Awaited<ReturnType<IdentityRepository['findBySubject']>>;
}

/**
 * A service with the identity connection and the audit log replaced.
 */
function build(options: {
  user?: ReturnType<typeof userRow> | undefined;
  groups?: string[];
  roles?: Role[];
  grants?: Array<{ user_id: string; client_id: string; source: string; deleted_at: Date | null }>;
  clients?: Array<{ id: string; slug: string }>;
} = {}) {
  const grants = options.grants ?? [];
  const clients = options.clients ?? [{ id: 'client-1', slug: 'acme' }];

  const identity = {
    findBySubject: vi.fn(async () => (options.user === undefined ? userRow() : options.user)),
    updateFromToken: vi.fn(async () => {}),
    provision: vi.fn(async () => ({ id: 'user-new' })),
    grantsFor: vi.fn(async () => grants),
    clientIdsForSlugs: vi.fn(async () => clients),
    grantedClientIds: vi.fn(async () => []),
    revokeGrant: vi.fn(async () => {}),
    grantFromGroup: vi.fn(async () => {}),
  } as unknown as IdentityRepository;

  const verifier = {
    verify: vi.fn(async () => ({
      subject: 'sub-1',
      email: 'someone@example.test',
      name: 'Someone',
      roles: options.roles ?? ['viewer'],
      groups: options.groups ?? [],
      claims: {},
    })),
  } as unknown as JwtVerifierService;

  const audit = {
    record: vi.fn(async () => {}),
    recordSafely: vi.fn(async () => true),
  } as unknown as AuditService;

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
  } as unknown as PinoLogger;

  const service = new AuthService(identity, verifier, logger, audit);

  return { service, identity, audit, logger };
}

/**
 * The audit rows written, as action and meta.
 */
function rows(audit: AuditService): Array<{ action: string; entity: string; meta: unknown }> {
  return (audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls.map(
    (call) =>
      ({
        actor: call[0],
        action: call[1],
        entity: call[2],
        entityId: call[3],
        meta: call[4],
      }) as unknown as { action: string; entity: string; meta: unknown },
  );
}

describe('the reconciliation', () => {
  it('records a grant that the identity provider gave', async () => {
    const { service, audit } = build({ groups: ['client-acme'] });

    await service.resolveUserFromToken('a-token');

    const written = rows(audit);

    expect(written).toHaveLength(1);
    expect(written[0].action).toBe('access.grant');
    expect(written[0].meta).toMatchObject({ client_id: 'client-1', source: 'keycloak' });
  });

  it('records a grant that was revoked and came back', async () => {
    const { service, audit } = build({
      groups: ['client-acme'],
      grants: [
        {
          user_id: 'user-1',
          client_id: 'client-1',
          source: 'keycloak',
          deleted_at: new Date(),
        },
      ],
    });

    await service.resolveUserFromToken('a-token');

    expect(rows(audit).map((row) => row.action)).toContain('access.grant');
  });

  it('records a revocation when the group is gone', async () => {
    const { service, audit } = build({
      groups: [],
      grants: [
        {
          user_id: 'user-1',
          client_id: 'client-1',
          source: 'keycloak',
          deleted_at: null,
        },
      ],
    });

    await service.resolveUserFromToken('a-token');

    const written = rows(audit);

    expect(written).toHaveLength(1);
    expect(written[0].action).toBe('access.revoke');
    expect(written[0].meta).toMatchObject({ client_id: 'client-1' });
  });

  /**
   * The reconciliation runs on every token resolution, so a grant that
   * was already revoked must not produce a row every time.
   */
  it('records nothing for a grant that was already revoked', async () => {
    const { service, audit, identity } = build({
      groups: [],
      grants: [
        {
          user_id: 'user-1',
          client_id: 'client-1',
          source: 'keycloak',
          deleted_at: new Date(),
        },
      ],
    });

    await service.resolveUserFromToken('a-token');

    expect(rows(audit)).toHaveLength(0);
    expect(identity.revokeGrant).not.toHaveBeenCalled();
  });

  it('records nothing when the access has not changed', async () => {
    const { service, audit } = build({
      groups: ['client-acme'],
      grants: [
        {
          user_id: 'user-1',
          client_id: 'client-1',
          source: 'keycloak',
          deleted_at: null,
        },
      ],
    });

    await service.resolveUserFromToken('a-token');

    expect(rows(audit)).toHaveLength(0);
  });

  it('leaves a grant an administrator made alone', async () => {
    const { service, audit, identity } = build({
      groups: [],
      grants: [
        {
          user_id: 'user-1',
          client_id: 'client-1',
          source: 'manual',
          deleted_at: null,
        },
      ],
    });

    await service.resolveUserFromToken('a-token');

    expect(rows(audit)).toHaveLength(0);
    expect(identity.revokeGrant).not.toHaveBeenCalled();
  });

  it('records a change of role, with the role it replaced', async () => {
    const { service, audit } = build({
      user: userRow({ role: 'viewer' }),
      roles: ['editor'],
    });

    await service.resolveUserFromToken('a-token');

    const written = rows(audit);

    expect(written).toHaveLength(1);
    expect(written[0].action).toBe('user.update');
    expect(written[0].meta).toMatchObject({
      changes: ['role'],
      role: 'editor',
      previous_role: 'viewer',
    });
  });

  it('records nothing when the role has not changed', async () => {
    const { service, audit } = build({ user: userRow({ role: 'viewer' }), roles: ['viewer'] });

    await service.resolveUserFromToken('a-token');

    expect(rows(audit)).toHaveLength(0);
  });

  /**
   * The reconciliation is on the path of every request, so it writes
   * through the safe path: a busy audit table must not take a sign-in
   * down with it. The behaviour itself is tested in the audit service's
   * own spec; what matters here is which method is called.
   */
  it('writes through the safe path', async () => {
    const { service, audit } = build({ groups: ['client-acme'] });

    await service.resolveUserFromToken('a-token');

    expect(audit.recordSafely).toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
