import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { APP_CONFIG } from '../../config/config.module';
import { describeError } from '../../common/logging/sanitize';
import type { AppConfig } from '../../config/configuration';

/**
 * The tokens the session endpoints deal with.
 */
interface KeycloakTokens {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  token_type?: string;
  expires_in?: number;
  /** Seconds until the refresh token itself expires. */
  refresh_expires_in?: number;
}

export interface SessionGrant {
  accessToken: string;
  refreshToken: string | null;
  idToken: string | null;
  /** Seconds until the access token expires. */
  expiresIn: number;
  /** Seconds until the refresh token expires, when the realm says. */
  refreshExpiresIn: number | null;
}

/**
 * The Keycloak grants the session endpoints use.
 *
 * The browser no longer talks to Keycloak's token endpoint at all. The
 * SPA hands over the authorization code and the PKCE verifier, and the
 * API exchanges them; from then on the API holds the refresh token in an
 * HttpOnly cookie and hands the SPA a short-lived access token (IQZ-012).
 *
 * The client is public, so there is no client secret: the exchange is
 * authenticated by the PKCE verifier and by the refresh token itself.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly logger: PinoLogger,
  ) {}

  /**
   * Exchange an authorization code for tokens.
   */
  async exchangeCode(code: string, codeVerifier: string): Promise<SessionGrant> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: this.config.keycloak.clientId,
      code,
      redirect_uri: this.config.session.redirectUri,
      code_verifier: codeVerifier,
    });

    return this.grant(body);
  }

  /**
   * Exchange a refresh token for a new access token.
   *
   * The realm rotates refresh tokens, so the response carries a new one
   * and the old one is revoked. A response without one means the old
   * token was consumed and there is nothing to replace it with, which
   * ends the session.
   */
  async refresh(refreshToken: string): Promise<SessionGrant> {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: this.config.keycloak.clientId,
      refresh_token: refreshToken,
    });

    const grant = await this.grant(body);

    if (!grant.refreshToken) {
      throw new SessionGrantError(
        'The realm did not rotate the refresh token, so the session cannot continue.',
      );
    }

    return grant;
  }

  /**
   * Revoke a refresh token.
   *
   * Ending the SSO session is not the same as revoking the token: a
   * refresh token that was copied beforehand stays usable until it is
   * used or expires, and the SSO session can outlive the sign-out.
   *
   * The answer says whether the token was revoked.
   *
   * It used to say nothing, and the failure was swallowed: the caller
   * cleared the cookie and told the user they had signed out, while the
   * refresh token was still live at the identity provider. The user
   * believed a sign-out that had not happened, and anybody holding a
   * copy of the token could still use it. The local session is over
   * either way, so the cookie is cleared either way, but the caller is
   * told which of the two happened.
   */
  async revoke(refreshToken: string): Promise<boolean> {
    const response = await fetch(this.config.keycloak.revocationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.config.keycloak.clientId,
        token: refreshToken,
        token_type_hint: 'refresh_token',
      }).toString(),
    }).catch((error: unknown) => {
      /**
       * The revocation failed.
       *
       * The refresh token is not in the error and is not logged: the
       * error is reduced to what it says about the network.
       */
      this.logger.warn({
        event: 'session.revocation_failed',
        outcome: 'error',
        ...describeError(error),
      });
      return null;
    });

    if (!response) return false;

    if (!response.ok) {
      this.logger.warn({
        event: 'session.revocation_refused',
        outcome: 'error',
        status: response.status,
      });

      return false;
    }

    return true;
  }

  /**
   * The URL that ends the SSO session at Keycloak.
   *
   * The id token identifies the session to end. Without it Keycloak
   * falls back to `logout_hint`, which needs a refresh token, and that
   * one has no business being in a URL.
   *
   * The hint is not optional. Keycloak needs it to know which session
   * to end: an end-session request without one redirects to the
   * post-logout URL and leaves the session alive, so the next sign-in
   * would be silently authenticated as whoever signed in last.
   *
   * Keycloak logs `LOGOUT_ERROR` with `session_expired` when the
   * session behind the hint is already gone, which is what happens
   * here: the refresh token was revoked a moment ago, and with
   * `revokeRefreshToken` on, revoking it ends the session. The logout
   * still redirects, and the session is gone, which is what it was for.
   */
  endSessionUrl(idToken: string | null): string {
    const params = new URLSearchParams({
      client_id: this.config.keycloak.clientId,
      post_logout_redirect_uri: `${this.config.appPublicUrl}/login`,
    });

    if (idToken) {
      params.set('id_token_hint', idToken);
    }

    return `${this.config.keycloak.endSessionEndpoint}?${params.toString()}`;
  }

  /**
   * A token request, and the shape it comes back in.
   */
  private async grant(body: URLSearchParams): Promise<SessionGrant> {
    const response = await fetch(this.config.keycloak.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const payload = (await response.json().catch(() => null)) as
      | (KeycloakTokens & { error?: string; error_description?: string })
      | null;

    if (!response.ok || !payload?.access_token) {
      throw new SessionGrantError(
        payload?.error_description ??
          payload?.error ??
          `The token endpoint answered ${response.status}.`,
      );
    }

    return {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token ?? null,
      idToken: payload.id_token ?? null,
      expiresIn: payload.expires_in ?? 300,
      refreshExpiresIn: payload.refresh_expires_in ?? null,
    };
  }
}

/**
 * A grant that Keycloak refused.
 *
 * The message is the reason, and the reason is not secret: it says what
 * went wrong with the code or the token, not anything about the user.
 */
export class SessionGrantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionGrantError';
  }
}
