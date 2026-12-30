import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isRole, type Role } from '@iqz-kb/shared';
import { PinoLogger } from 'nestjs-pino';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { JwtVerifierService, TokenVerificationError } from './jwt-verifier.service';
import { IdentityRepository } from './identity.repository';
import { AuditService } from '../../db/audit.service';
import type { AuthFailureReason, VerifiedToken } from './auth.types';

/** Keycloak group naming convention that maps to a client. */
const CLIENT_GROUP_PREFIX = 'client-';

/**
 * How long a resolved principal is reused before the database is consulted
 * again. The cache key includes the tail of the token, so a refreshed token
 * resolves immediately rather than serving a stale entry.
 */
const RESOLVE_CACHE_TTL_MS = 60_000;

interface CacheEntry {
  user: AuthenticatedUser;
  expiresAt: number;
}

/**
 * The outcome of resolving a token.
 *
 * The reason is carried rather than logged here, because the caller is
 * the one that knows where the request came from and who it was for, and
 * a refusal that is written down is worth nothing without those. The
 * caller writes it down.
 */
interface AuthResolution {
  /** The principal, when the token was good. */
  user: AuthenticatedUser | null;
  /** Why the token was refused, when it was. */
  reason?: AuthFailureReason;
  /** The user the token named, when it named one. */
  actorId?: string | null;
}

@Injectable()
export class AuthService {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    /**
     * The privileged identity connection. Resolving a principal means
     * reading and provisioning the user row before we know who the user is,
     * which the RLS policies on `users` deliberately prevent.
     */
    private readonly identity: IdentityRepository,
    private readonly verifier: JwtVerifierService,
    private readonly logger: PinoLogger,
    /**
     * The audit log.
     *
     * The reconciliation that grants a user access to a client, and the
     * write that changes a user's role, both happen here. They are
     * changes of privilege, and a change of privilege that leaves no
     * record is one nobody can answer for.
     */
    private readonly audit: AuditService,
  ) {}

  /**
   * Resolve a bearer token into a principal.
   *
   * The local user record is read from the database rather than trusted from
   * the token, so a role change or a revoked client grant takes effect
   * without the user needing to sign in again.
   */
  async resolveUserFromToken(token: string): Promise<AuthResolution> {
    const cacheKey = this.cacheKey(token);
    const cached = this.cache.get(cacheKey);

    if (cached && cached.expiresAt > Date.now()) {
      return { user: cached.user };
    }

    let verified: VerifiedToken;

    try {
      verified = await this.verifier.verify(token);
    } catch (error) {
      if (error instanceof TokenVerificationError) {
        return { user: null, reason: error.reason };
      }

      return { user: null, reason: 'invalid_signature' };
    }

    const resolution = await this.provision(verified);

    if (resolution.user) {
      this.cache.set(cacheKey, { user: resolution.user, expiresAt: Date.now() + RESOLVE_CACHE_TTL_MS });
      this.pruneCache();
    }

    return resolution;
  }

  /**
   * The user a token names, when the token can be believed.
   *
   * The sign-out route needs this: the session routes are authenticated
   * by the cookie and carry no bearer token, so the principal has to
   * come from somewhere else. The token is verified before the subject
   * is read, so a token that was made up names nobody, and the record
   * of the sign-out says so rather than guessing.
   *
   * Nothing is written: the row is read and the id returned, so that
   * resolving an actor cannot provision a user as a side effect.
   */
  async resolveActor(token: string | null): Promise<string | null> {
    if (!token) return null;

    try {
      const verified = await this.verifier.verify(token);
      const row = await this.identity.findBySubject(verified.subject);

      return row?.id ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Create or refresh the local user record from the token's claims, then
   * reconcile client access from Keycloak groups.
   */
  private async provision(verified: VerifiedToken): Promise<AuthResolution> {
    const identityRole = this.pickRole(verified.roles);
    const email = (verified.email ?? verified.subject).toLowerCase();

    const current = await this.identity.findBySubject(verified.subject);

    if (current && !current.is_active) {
      return { user: null, reason: 'deactivated_user', actorId: current.id };
    }

    /**
     * A deleted user does not sign in.
     *
     * The row is read before the check on purpose: the identity role
     * bypasses Row Level Security, so a deleted row is still here, and
     * filtering it out of the read would make the service try to
     * *provision* a second user with the same subject, which the
     * unique constraint on `keycloak_sub` would refuse, as a 500 rather
     * than a refusal.
     */
    if (current?.deleted_at) {
      return { user: null, reason: 'deleted_user', actorId: current.id };
    }

    /**
     * A role pinned by an administrator wins over the token's role. The
     * override is the exception, not the rule: it is null for everyone
     * else, and clearing it hands the role back to Keycloak.
     */
    const role = current?.role_override ?? identityRole;

    let userId: string;

    if (current) {
      userId = current.id;

      // Only write when something actually changed: this runs on every
      // request once the cache expires.
      if (
        current.email !== email ||
        current.display_name !== verified.name ||
        current.role !== role ||
        current.identity_role !== identityRole
      ) {
        await this.identity.updateFromToken(userId, {
          email,
          display_name: verified.name,
          role,
          identity_role: identityRole,
        });

        /**
         * A change of role is a change of privilege, and a privilege
         * change that leaves no record is a privilege change nobody can
         * answer for.
         *
         * The name and the address are not recorded: the id is what every
         * other table refers to the user by, and the address is personal
         * data that the log has no reason to carry. The role is.
         *
         * The actor is left empty. Nobody did this by hand: the identity
         * provider asserted the role and the reconciliation wrote it down,
         * which is the same convention the grants follow. See migration
         * 016.
         */
        if (current.role !== role) {
          await this.audit.recordSafely(
            null,
            'user.update',
            'user',
            userId,
            {
              changes: ['role'],
              role,
              previous_role: current.role,
              source: 'identity_provider',
            },
          );
        }
      }
    } else {
      const inserted = await this.identity.provision({
        keycloak_sub: verified.subject,
        email,
        display_name: verified.name,
        role,
        identity_role: identityRole,
      });

      userId = inserted.id;

      /**
       * The user is recorded by its id, not by its email address.
       *
       * The id is what everything else in the system refers to the user
       * by, and an email address is a piece of personal data that the
       * log has no reason to carry.
       */
      this.logger.info({
        event: 'user.provisioned',
        outcome: 'success',
        actor_id: userId,
        role,
      });
    }

    await this.syncClientAccess(userId, verified.groups);

    const clientIds = await this.loadClientIds(userId);

    return {
      user: {
        id: userId,
        keycloakSub: verified.subject,
        email,
        displayName: verified.name,
        role,
        clientIds,
      },
    };
  }

  private pickRole(roles: string[]): Role {
    // Highest-privilege role wins if Keycloak grants several.
    const ordered: Role[] = ['admin', 'editor', 'developer', 'viewer'];
    for (const role of ordered) {
      if (roles.includes(role)) return role;
    }

    for (const role of roles) {
      if (isRole(role)) return role;
    }

    // Unknown roles are ignored; `viewer` is the safe default.
    return 'viewer';
  }

  /**
   * Reconcile client access from Keycloak groups.
   *
   * A group named `client-acme` grants access to the client whose slug is
   * `acme`. Grants sourced from Keycloak are replaced wholesale; manually
   * granted access is left alone.
   */
  private async syncClientAccess(userId: string, groups: string[]): Promise<void> {
    const clientSlugs = groups
      .map((g) => g.replace(/^\//, ''))
      .filter((g) => g.startsWith(CLIENT_GROUP_PREFIX))
      .map((g) => g.slice(CLIENT_GROUP_PREFIX.length));

    const existingGrants = await this.identity.grantsFor(userId);

    const clients = await this.identity.clientIdsForSlugs(clientSlugs);

    const clientIdBySlug = new Map(clients.map((c) => [c.slug, c.id]));
    const desiredClientIds = new Set<string>();

    for (const slug of clientSlugs) {
      const id = clientIdBySlug.get(slug);
      if (id) desiredClientIds.add(id);
    }

    for (const grant of existingGrants) {
      const source = (grant as { source?: string }).source ?? 'keycloak';
      if (source === 'keycloak' && !desiredClientIds.has(grant.client_id)) {
        /**
         * A grant that was already revoked is left alone.
         *
         * A revoked grant is still a row, and the reconciliation has to
         * be able to see it to bring it back when the group returns.
         * Revoking it again would stamp a row that is already stamped,
         * and would write an audit row every time the reconciliation
         * ran, which is every minute for every signed-in user.
         */
        if (grant.deleted_at) continue;

        await this.identity.revokeGrant(userId, grant.client_id);

        /**
         * A revocation is a change of privilege, so it is recorded: the
         * row names the user, the client and where the grant came from.
         * The actor is left empty, because nobody revoked it by hand:
         * the identity provider withdrew the group. See migration 016.
         */
        await this.audit.recordSafely(null, 'access.revoke', 'user', userId, {
          client_id: grant.client_id,
          source,
        });
      }
    }

    for (const clientId of desiredClientIds) {
      /**
       * A grant that is already there, and still live, is left alone.
       *
       * A grant that was revoked is not: the row is still there, and
       * the group is back, so the grant comes back to life rather than
       * the row standing in the way of a new one.
       */
      const already = existingGrants.some(
        (g) => g.client_id === clientId && !g.deleted_at,
      );
      if (already) continue;

      await this.identity.grantFromGroup(userId, clientId);

      /**
       * A grant is a change of privilege, so it is recorded the same way
       * the revocation is: the row names the user and the client, the
       * actor is left empty because the group did it rather than a
       * person, and the write is safe, because a busy audit table must
       * not take a sign-in down with it.
       */
      await this.audit.recordSafely(null, 'access.grant', 'user', userId, {
        client_id: clientId,
        source: 'keycloak',
      });
    }
  }

  private async loadClientIds(userId: string): Promise<string[]> {
    return this.identity.grantedClientIds(userId);
  }

  private cacheKey(token: string): string {
    /**
     * A hash of the token, not a piece of it.
     *
     * The tail of the token changes on every refresh, so a refreshed
     * token never hits a stale cache entry. A hash says the same thing
     * and keeps a fragment of a credential out of the process's memory.
     */
    return createHash('sha256').update(token).digest('hex');
  }

  private pruneCache(): void {
    if (this.cache.size < 500) return;

    const now = Date.now();
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(key);
    }
  }
}
