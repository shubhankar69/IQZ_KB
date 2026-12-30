import {
  Body,
  Controller,
  ForbiddenException,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/configuration';
import { Public } from '../../common/decorators/public.decorator';
import { routeOf } from '../../common/logging/route';
import { SecurityAuditLoggerService } from '../../common/security-audit-logger.service';
import {
  BadRequestResponse,
  ForbiddenResponse,
  InternalServerErrorResponse,
  TooManyRequestsResponse,
  UnauthorizedResponse,
} from '../../common/swagger/api-responses';
import { ExchangeSessionDto } from './session.dto';
import { LogoutResponseDto, SessionResponseDto } from './auth.response';
import { AuthService } from './auth.service';
import { SessionGrantError, SessionService, type SessionGrant } from './session.service';

/**
 * The session, and the browser's half of it.
 *
 * The refresh token lives in an HttpOnly cookie, so no script in the
 * origin can read it, and the browser keeps it across reloads and tabs
 * without the SPA ever seeing it (IQZ-012). What the SPA holds is an
 * access token, in memory, for the length of the tab.
 *
 * The API stays a resource server for the application routes: they are
 * authenticated with the bearer token, and nothing else. These routes
 * are the only ones that read the cookie, and they are the only ones
 * that talk to Keycloak's token endpoint.
 */
@ApiTags('auth')
@Controller('auth/session')
export class SessionController {
  /**
   * The id token, kept apart from the refresh token.
   *
   * It is only used to end the SSO session at sign-out, which needs an
   * `id_token_hint`. The refresh token would do the job too, but it
   * would have to travel in a URL, and a token in a URL ends up in the
   * browser history and in the server's access log.
   */
  private static readonly ID_TOKEN_COOKIE = 'iqz-kb-id-token';

  constructor(
    private readonly session: SessionService,
    private readonly auth: AuthService,
    private readonly security: SecurityAuditLoggerService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Sign in.
   *
   * The SPA sends the authorization code and the PKCE verifier; the API
   * exchanges them at Keycloak and keeps the refresh token in the
   * cookie. The SPA gets the access token and nothing else.
   */
  @Public()
  @Post()
  @ApiOperation({
    summary: 'Sign in',
    description:
      'Exchange an authorization code and a PKCE verifier for an access ' +
      'token. The SPA did the authorization-code flow with the identity ' +
      'provider already; this is the last step of it.\n\n' +
      'The refresh token is not in the answer. It is set as an HttpOnly ' +
      'cookie, scoped to the session routes, and no script in the origin ' +
      'can read it.\n\n' +
      'The request has to come from the application: an `Origin` header ' +
      'that is not the application\'s own origin is refused with a 403.',
  })
  @ApiResponse({
    status: 201,
    description:
      'The access token, and the session cookie. The cookie is set on the ' +
      'answer as a `Set-Cookie` header.',
    type: SessionResponseDto,
  })
  @BadRequestResponse('The body was refused: a code or a verifier that broke its rule.')
  @UnauthorizedResponse('The code or the verifier was refused by the identity provider.')
  @ForbiddenResponse('The request did not come from the application.')
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  async exchange(
    @Req() request: Request,
    @Body() body: ExchangeSessionDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    await this.assertSameOrigin(request);

    let grant;

    try {
      grant = await this.session.exchangeCode(body.code, body.codeVerifier);
    } catch (error) {
      await this.security.record({
        event: 'auth.login_failed',
        outcome: 'denied',
        reason: 'authorization_code_rejected',
        sourceIp: request.ip ?? null,
        route: routeOf(request),
        method: request.method,
      });

      throw this.asUnauthorized(error);
    }

    /**
     * The principal is resolved from the access token that was just
     * issued, so that the record of the sign-in says who signed in.
     *
     * The resolution also provisions the user, which is the work the
     * first request would otherwise have done, so it is not extra work
     * so much as work moved earlier.
     */
    const resolution = await this.auth.resolveUserFromToken(grant.accessToken);

    /**
     * The principal has to resolve.
     *
     * A sign-in that names nobody is not a sign-in. The user may be
     * deactivated or deleted, or the token may not have been verifiable,
     * and the reason is in a closed vocabulary, so the record says which.
     *
     * The request is refused as well. A session the API will refuse
     * every request against is not a session, and a caller who is handed
     * a token that cannot be used has been told the sign-in worked when
     * it did not. The reason is not in the answer: which of the three it
     * was is not the caller's business.
     */
    if (!resolution.user) {
      await this.security.record({
        event: 'auth.login_failed',
        outcome: 'denied',
        reason: resolution.reason ?? 'invalid_signature',
        sourceIp: request.ip ?? null,
        route: routeOf(request),
        method: request.method,
      });

      throw new UnauthorizedException('The sign-in could not be completed.');
    }

    await this.security.record({
      event: 'auth.login',
      outcome: 'success',
      actorId: resolution.user.id,
      sourceIp: request.ip ?? null,
      route: routeOf(request),
      method: request.method,
    });

    this.setSessionCookies(response, grant);

    return {
      accessToken: grant.accessToken,
      expiresIn: grant.expiresIn,
    };
  }

  /**
   * A new access token, from the cookie.
   *
   * The SPA calls this when the access token is about to expire, and
   * when it starts up: the cookie is the session, so a reload or a
   * second tab needs nothing else.
   */
  @Public()
  @Post('refresh')
  @ApiCookieAuth('session')
  @ApiOperation({
    summary: 'Refresh the access token',
    description:
      'A new access token, from the session cookie. The cookie is the ' +
      'session, so a reload or a second tab needs nothing else.\n\n' +
      'The refresh token is rotated: the answer sets a new cookie, and ' +
      'the old one is no longer good. A refresh that arrives with a token ' +
      'that has already been used is refused with a 401, and the cookie ' +
      'is left alone so that the next attempt, with the token the browser ' +
      'now holds, succeeds.',
  })
  @ApiResponse({
    status: 201,
    description:
      'A new access token, and the rotated cookie. The cookie is set on ' +
      'the answer as a `Set-Cookie` header.',
    type: SessionResponseDto,
  })
  @UnauthorizedResponse('There is no session, or the refresh token was refused.')
  @ForbiddenResponse('The request did not come from the application.')
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    await this.assertSameOrigin(request);

    const refreshToken = this.readCookie(request, this.config.session.cookieName);
    if (!refreshToken) {
      await this.security.record({
        event: 'auth.login_failed',
        outcome: 'denied',
        reason: 'no_session',
        sourceIp: request.ip ?? null,
        route: routeOf(request),
        method: request.method,
      });

      throw new UnauthorizedException('There is no session.');
    }

    let grant;

    try {
      grant = await this.session.refresh(refreshToken);
    } catch (error) {
      /**
       * The cookie is not cleared here.
       *
       * A refresh token that has already been used is refused, and that
       * is what happens when another tab of the same browser refreshed
       * first and the realm rotated the token. The browser holds the
       * new token now, so the next attempt succeeds. Clearing the
       * cookie would throw the session away instead.
       */
      await this.security.record({
        event: 'auth.login_failed',
        outcome: 'denied',
        reason: 'session_refresh_failed',
        sourceIp: request.ip ?? null,
        route: routeOf(request),
        method: request.method,
      });

      throw this.asUnauthorized(error);
    }

    this.setSessionCookies(response, grant);

    return {
      accessToken: grant.accessToken,
      expiresIn: grant.expiresIn,
    };
  }

  /**
   * Sign out.
   *
   * The refresh token is revoked at Keycloak, so a copy of it that was
   * taken beforehand is worthless, and the cookie is cleared. The URL
   * that ends the SSO session comes back to the SPA, which navigates to
   * it: the browser has to leave for Keycloak for that to happen.
   */
  @Public()
  @Post('logout')
  @ApiCookieAuth('session')
  @ApiOperation({
    summary: 'Sign out',
    description:
      'Revoke the refresh token and clear the cookie. The answer is the ' +
      'URL that ends the single sign-on session at the identity ' +
      'provider: the browser has to navigate to it, because the session ' +
      'cannot be ended from inside the page.\n\n' +
      'The revocation happens here rather than at the identity provider, ' +
      'so a refresh token that was copied beforehand is worthless even if ' +
      'the browser never reaches the provider.',
  })
  @ApiResponse({
    status: 201,
    description:
      'The URL that ends the SSO session. The cookie is cleared on the ' +
      'answer as a `Set-Cookie` header.',
    type: LogoutResponseDto,
  })
  @ForbiddenResponse('The request did not come from the application.')
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ logoutUrl: string; revoked: boolean }> {
    await this.assertSameOrigin(request);

    const refreshToken = this.readCookie(request, this.config.session.cookieName);
    const idToken = this.readCookie(request, SessionController.ID_TOKEN_COOKIE);

    /**
     * The revocation comes first, and it is the part that matters.
     *
     * Ending the SSO session would kill the refresh token with it, but
     * only if the browser gets there. Revoking it here means a refresh
     * token that was copied beforehand is worthless even if the browser
     * never reaches Keycloak.
     *
     * The price is a `LOGOUT_ERROR` in Keycloak's log: with
     * `revokeRefreshToken` on, the revocation ends the session, so the
     * end-session request that follows arrives with a hint for a session
     * that is already gone. The logout still redirects, and the session
     * is gone, which is what it was for.
     *
     * Whether the revocation happened is carried on the answer. The
     * local session ends either way, because the cookie is cleared
     * either way, but a token that is still live at the identity
     * provider is worth saying out loud.
     */
    const revoked = refreshToken ? await this.session.revoke(refreshToken) : true;

    /**
     * Who signed out.
     *
     * The session routes are authenticated by the cookie and carry no
     * bearer token, so the principal is read out of the id token, which
     * is verified before it is believed. A token that cannot be
     * verified names nobody, and the record says so rather than
     * guessing.
     */
    await this.security.record({
      event: 'auth.logout',
      outcome: 'success',
      actorId: await this.auth.resolveActor(idToken),
      sourceIp: request.ip ?? null,
      route: routeOf(request),
      method: request.method,
      details: { revoked },
    });

    this.clearSessionCookies(response);

    return { logoutUrl: this.session.endSessionUrl(idToken), revoked };
  }

  /**
   * The cookie that carries the session.
   */
  private setSessionCookies(
    response: Response,
    grant: SessionGrant,
  ): void {
    const { cookieName, cookiePath, cookieSecure, cookieSameSite } = this.config.session;

    /**
     * The cookie lives as long as the refresh token does. The realm
     * reports that lifetime; without it the realm's session idle
     * timeout is used.
     */
    const maxAge = (grant.refreshExpiresIn ?? SESSION_COOKIE_MAX_AGE_SECONDS) * 1000;

    if (grant.refreshToken) {
      response.cookie(cookieName, grant.refreshToken, {
        httpOnly: true,
        secure: cookieSecure,
        sameSite: cookieSameSite,
        path: cookiePath,
        maxAge,
      });
    }

    if (grant.idToken) {
      response.cookie(SessionController.ID_TOKEN_COOKIE, grant.idToken, {
        httpOnly: true,
        secure: cookieSecure,
        sameSite: cookieSameSite,
        path: cookiePath,
        maxAge,
      });
    }
  }

  private clearSessionCookies(response: Response): void {
    const { cookieName, cookiePath, cookieSecure, cookieSameSite } = this.config.session;

    response.clearCookie(cookieName, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: cookieSameSite,
      path: cookiePath,
    });

    response.clearCookie(SessionController.ID_TOKEN_COOKIE, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: cookieSameSite,
      path: cookiePath,
    });
  }

  /**
   * A cookie from the request.
   *
   * The header is parsed here rather than with a middleware: there is
   * one cookie, on two routes, and a dependency would be more machinery
   * than the job needs.
   */
  private readCookie(request: Request, name: string): string | null {
    const header = request.headers.cookie;
    if (!header) return null;

    for (const part of header.split(';')) {
      const index = part.indexOf('=');
      if (index < 0) continue;

      if (part.slice(0, index).trim() === name) {
        return decodeURIComponent(part.slice(index + 1).trim());
      }
    }

    return null;
  }

  /**
   * The request has to come from the app.
   *
   * The cookie is what authenticates the session routes, so a request
   * from another site must not be able to use it. `SameSite=Strict`
   * already keeps the cookie away from a cross-site request; this is the
   * second lock on the same door, and it is the one that still holds if
   * a deployment has to relax `SameSite` to `none`.
   *
   * A request without an `Origin` header is allowed: it is not a
   * browser request from another site.
   */
  private async assertSameOrigin(request: Request): Promise<void> {
    const origin = request.headers.origin;
    if (!origin) return;

    if (origin !== this.config.appPublicUrl) {
      await this.security.record({
        event: 'auth.denied',
        outcome: 'denied',
        reason: 'origin_not_allowed',
        sourceIp: request.ip ?? null,
        route: routeOf(request),
        method: request.method,
      });

      throw new ForbiddenException('The request did not come from the app.');
    }
  }

  private asUnauthorized(error: unknown): UnauthorizedException {
    if (error instanceof SessionGrantError) {
      return new UnauthorizedException(error.message);
    }

    return new UnauthorizedException('The session could not be continued.');
  }
}

/**
 * What the SPA gets from a session route.
 */
interface SessionResponse {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

/**
 * How long the cookie lives, in milliseconds.
 *
 * The realm reports the refresh token's lifetime in the response, and
 * that is what the cookie should follow. This is the value used when the
 * realm does not report one: the realm's session idle timeout.
 */
const SESSION_COOKIE_MAX_AGE_SECONDS = 30 * 60;
