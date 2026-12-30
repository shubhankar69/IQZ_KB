import { Inject, Injectable } from '@nestjs/common';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { JwksClient, type SigningKey } from 'jwks-rsa';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/configuration';
import {
  AUTH_FAILURE_MESSAGES,
  type AuthFailureReason,
  type VerifiedToken,
} from './auth.types';

/**
 * Token verification.
 *
 * The API is an OAuth2 resource server: it verifies tokens that the SPA
 * obtained from Keycloak and never issues them.
 *
 * Three checks matter beyond the default signature-and-expiry validation:
 *
 *   - **RS256 is pinned.** Without it, a realm misconfigured to roll over to
 *     a symmetric key would allow an alg-confusion attack.
 *   - **The issuer is checked.** A token minted by a different realm on the
 *     same Keycloak instance must not be accepted.
 *   - **The audience is checked.** Without it, a token minted for any other
 *     client in the same realm, including a service-account token, would
 *     pass, because the signature is equally valid.
 */
@Injectable()
export class JwtVerifierService {
  private readonly jwksClient: JwksClient;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.jwksClient = new JwksClient({
      jwksUri: config.keycloak.jwksUri,
      // Cache the signing keys so every request does not hit Keycloak.
      cache: true,
      cacheMaxAge: 10 * 60 * 1000,
      // Do not let a burst of requests turn into a burst of JWKS fetches.
      rateLimit: true,
      jwksRequestsPerMinute: 10,
    });
  }

  async verify(token: string): Promise<VerifiedToken> {
    const decoded = jwt.decode(token, { complete: true });

    if (!decoded || !decoded.header.kid) {
      throw new TokenVerificationError('no_key_id');
    }

    let signingKey: SigningKey;

    try {
      signingKey = await this.jwksClient.getSigningKey(decoded.header.kid);
    } catch {
      /**
       * The key could not be fetched.
       *
       * The message from the library is not kept: it names the URL the
       * key was wanted from, and that URL is configuration.
       */
      throw new TokenVerificationError('key_fetch_failed');
    }

    let claims: JwtPayload;

    try {
      claims = jwt.verify(token, signingKey.getPublicKey(), {
        algorithms: ['RS256'],
        issuer: this.config.keycloak.issuer,
        audience: this.config.keycloak.expectedAudience,
      }) as JwtPayload;
    } catch (error) {
      throw new TokenVerificationError(reasonFor(error));
    }

    if (!claims.sub) {
      throw new TokenVerificationError('no_subject');
    }

    return {
      subject: claims.sub,
      email: (claims.email as string | undefined) ?? null,
      name:
        (claims.name as string | undefined) ??
        (claims.preferred_username as string | undefined) ??
        (claims.email as string | undefined) ??
        claims.sub,
      roles: this.extractRoles(claims),
      groups: extractGroups(claims),
      claims,
    };
  }

  /**
   * Read the roles from this application's own client.
   *
   * Client roles rather than realm roles: the realm is shared with other
   * applications, and a role name like `admin` would be ambiguous there.
   * A client role is namespaced: `iqz-kb-web:admin` is unambiguous.
   *
   * The realm roles are a fallback, and it is off by default.
   *
   * The reason the comment above gives is the reason the fallback cannot
   * be on: a realm role named `admin` is exactly the ambiguous name, and
   * reading it means a user created in the shared realm for another
   * application arrives here with whatever role that realm happens to
   * call its own. The shipped realm made that concrete, because it
   * granted `developer` to every new user.
   *
   * A deployment whose realm genuinely holds this application's roles can
   * turn the fallback on with `KEYCLOAK_ALLOW_REALM_ROLES`. Without it, a
   * token with no client role is provisioned as a `viewer`, which is the
   * safe default.
   */
  private extractRoles(claims: JwtPayload): string[] {
    const resourceAccess = claims.resource_access as
      | Record<string, { roles?: string[] }>
      | undefined;

    const clientRoles = resourceAccess?.[this.config.keycloak.clientId]?.roles ?? [];
    if (clientRoles.length > 0) return clientRoles;

    if (!this.config.keycloak.allowRealmRoles) return [];

    const realmAccess = claims.realm_access as { roles?: string[] } | undefined;
    return realmAccess?.roles ?? [];
  }
}

/**
 * Client-access groups.
 *
 * The realm's `iqz-kb-groups` client scope maps Keycloak groups into the
 * `groups` claim. With `full.path` disabled these are bare group names,
 * which is what the `client-<slug>` convention expects.
 */
function extractGroups(claims: JwtPayload): string[] {
  const raw = claims.groups;

  if (Array.isArray(raw)) {
    return raw.filter((g): g is string => typeof g === 'string');
  }

  return [];
}

/**
 * A token that was refused.
 *
 * The error carries the reason and nothing else. The message the token
 * library produced says what it expected the issuer and the audience to
 * be, and that is configuration rather than a fact about the caller, so
 * it is dropped and replaced with one of the messages written down in
 * `auth.types.ts`.
 */
export class TokenVerificationError extends Error {
  constructor(readonly reason: AuthFailureReason) {
    super(AUTH_FAILURE_MESSAGES[reason]);
    this.name = 'TokenVerificationError';
  }
}

/**
 * The reason a token was refused.
 *
 * The library says why in a sentence and the sentence is not kept, so
 * the sentence is read once here and turned into a code. The order
 * matters: the library says "jwt issuer invalid. expected: ...", which
 * names the issuer, and the audience and the algorithm say the same
 * thing in their own words.
 */
function reasonFor(error: unknown): AuthFailureReason {
  const message = error instanceof Error ? error.message.toLowerCase() : '';

  if (message.includes('expired')) return 'expired_token';
  if (message.includes('issuer')) return 'issuer_mismatch';
  if (message.includes('audience')) return 'audience_mismatch';
  if (message.includes('algorithm')) return 'invalid_algorithm';
  if (message.includes('signature')) return 'invalid_signature';
  if (message.includes('malformed') || message.includes('must be provided')) {
    return 'malformed_token';
  }

  return 'invalid_signature';
}
