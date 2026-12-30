import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../config/configuration';
import { SessionController } from './session.controller';
import { SessionGrantError, type SessionService } from './session.service';
import type { AuthService } from './auth.service';
import type { SecurityAuditLoggerService } from '../../common/security-audit-logger.service';

/**
 * The session routes.
 *
 * The refresh token is in an HttpOnly cookie, so the rules under test are
 * about that cookie: that it is not readable by a script, that it is
 * scoped to the routes that need it, that it is rotated with the
 * refresh token, and that a request from another site cannot use it
 * (IQZ-012).
 */

const CONFIG = {
  appPublicUrl: 'http://localhost:5173',
  session: {
    cookieName: 'iqz-kb-session',
    cookiePath: '/api/auth',
    cookieSecure: true,
    cookieSameSite: 'strict',
    redirectUri: 'http://localhost:5173/login',
  },
} as unknown as AppConfig;

const GRANT = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  idToken: 'id-1',
  expiresIn: 300,
  refreshExpiresIn: 1800,
};

function controllerWithStub(
  overrides: Partial<SessionService> = {},
  authOverrides: Partial<AuthService> = {},
) {
  const session = {
    exchangeCode: vi.fn().mockResolvedValue(GRANT),
    refresh: vi.fn().mockResolvedValue(GRANT),
    revoke: vi.fn().mockResolvedValue(true),
    endSessionUrl: vi.fn().mockReturnValue('http://keycloak.test/logout'),
    ...overrides,
  } as unknown as SessionService;

  /**
   * The auth service, as far as the session routes use it.
   *
   * The routes resolve the principal so that the record of a sign-in
   * says who signed in, and read the principal of a sign-out out of the
   * id token. Both are stubs here: what is under test is the cookie.
   */
  const auth = {
    resolveUserFromToken: vi.fn().mockResolvedValue({ user: { id: 'u1' } }),
    resolveActor: vi.fn().mockResolvedValue('u1'),
    ...authOverrides,
  } as unknown as AuthService;

  /**
   * The security events, watched rather than swallowed: what the sign-in
   * was recorded as is part of what the route does.
   */
  const security = {
    record: vi.fn(async () => {}),
  } as unknown as SecurityAuditLoggerService;

  const controller = new SessionController(session, auth, security, CONFIG);

  const response = {
    cookie: vi.fn(),
    clearCookie: vi.fn(),
  };

  const request = (headers: Record<string, string> = {}) =>
    ({ headers }) as unknown as Parameters<SessionController['refresh']>[0];

  return { controller, session, response, request, security };
}

describe('the session routes', () => {
  it('exchanges the code and answers with the access token alone', async () => {
    const { controller, session, response, request } = controllerWithStub();

    const result = await controller.exchange(
      request(),
      { code: 'the-code', codeVerifier: 'the-verifier' },
      response as never,
    );

    expect(session.exchangeCode).toHaveBeenCalledWith('the-code', 'the-verifier');
    expect(result).toEqual({ accessToken: 'access-1', expiresIn: 300 });

    // The refresh token is not in the answer. It is in the cookie, and
    // the cookie is not readable by a script.
    expect(JSON.stringify(result)).not.toContain('refresh-1');
  });

  it('sets the cookie so that no script can read it', async () => {
    const { controller, response, request } = controllerWithStub();

    await controller.exchange(
      request(),
      { code: 'the-code', codeVerifier: 'the-verifier' },
      response as never,
    );

    expect(response.cookie).toHaveBeenCalledWith(
      'iqz-kb-session',
      'refresh-1',
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        sameSite: 'strict',
        path: '/api/auth',
      }),
    );
  });

  it('refreshes from the cookie and rotates it', async () => {
    const { controller, session, response, request } = controllerWithStub();

    const result = await controller.refresh(
      request({ cookie: 'iqz-kb-session=refresh-1' }),
      response as never,
    );

    expect(session.refresh).toHaveBeenCalledWith('refresh-1');
    expect(result.accessToken).toBe('access-1');

    // The new refresh token replaces the old one in the cookie.
    expect(response.cookie).toHaveBeenCalledWith(
      'iqz-kb-session',
      'refresh-1',
      expect.anything(),
    );
  });

  it('refuses a refresh when there is no cookie', async () => {
    const { controller, session, response, request } = controllerWithStub();

    await expect(
      controller.refresh(request(), response as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(session.refresh).not.toHaveBeenCalled();
  });

  it('does not clear the cookie when the refresh token is refused', async () => {
    const { controller, response, request } = controllerWithStub({
      refresh: vi.fn().mockRejectedValue(new SessionGrantError('already used')),
    });

    await expect(
      controller.refresh(request({ cookie: 'iqz-kb-session=refresh-1' }), response as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    /**
     * Another tab of the same browser may have refreshed first and
     * rotated the token. The browser holds the new one now, so the next
     * attempt succeeds. Clearing the cookie here would throw the
     * session away instead.
     */
    expect(response.clearCookie).not.toHaveBeenCalled();
  });

  it('refuses a request from another site', async () => {
    const { controller, session, response, request } = controllerWithStub();

    await expect(
      controller.refresh(
        request({ cookie: 'iqz-kb-session=refresh-1', origin: 'https://elsewhere.test' }),
        response as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(session.refresh).not.toHaveBeenCalled();

    // The exchange is not authenticated by the cookie, but it is still
    // the app's route and nothing else's.
    await expect(
      controller.exchange(
        request({ origin: 'https://elsewhere.test' }),
        { code: 'the-code', codeVerifier: 'the-verifier' },
        response as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(session.exchangeCode).not.toHaveBeenCalled();
  });

  /**
   * A sign-in that names nobody is not a sign-in.
   *
   * The principal may not have resolved because the user is deactivated
   * or deleted, or because the token could not be verified. The record
   * has to say which, and the request has to be refused: a caller who
   * is handed a token the API will refuse every request against has
   * been told the sign-in worked when it did not.
   */
  it('refuses a sign-in whose principal does not resolve', async () => {
    const { controller, response, request, security } = controllerWithStub({}, {
      resolveUserFromToken: vi.fn().mockResolvedValue({
        user: null,
        reason: 'deactivated_user',
      }),
    } as unknown as Partial<AuthService>);

    await expect(
      controller.exchange(
        request(),
        { code: 'the-code', codeVerifier: 'the-verifier' },
        response as never,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const recorded = (security.record as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<
      string,
      unknown
    >;

    expect(recorded).toMatchObject({
      event: 'auth.login_failed',
      outcome: 'denied',
      reason: 'deactivated_user',
    });

    // The sign-in was not recorded as a success.
    expect(
      (security.record as ReturnType<typeof vi.fn>).mock.calls.filter(
        (call) => (call[0] as Record<string, unknown>).event === 'auth.login',
      ),
    ).toHaveLength(0);
  });

  it('does not set the cookie for a sign-in that did not happen', async () => {
    const { controller, response, request } = controllerWithStub({}, {
      resolveUserFromToken: vi.fn().mockResolvedValue({
        user: null,
        reason: 'deleted_user',
      }),
    } as unknown as Partial<AuthService>);

    await expect(
      controller.exchange(
        request(),
        { code: 'the-code', codeVerifier: 'the-verifier' },
        response as never,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(response.cookie).not.toHaveBeenCalled();
  });

  it('records a sign-in that names who signed in', async () => {
    const { controller, response, request, security } = controllerWithStub();

    await controller.exchange(
      request(),
      { code: 'the-code', codeVerifier: 'the-verifier' },
      response as never,
    );

    expect((security.record as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'auth.login',
      outcome: 'success',
      actorId: 'u1',
    });
  });

  it('revokes the refresh token and clears the cookie at sign-out', async () => {
    const { controller, session, response, request } = controllerWithStub();

    const result = await controller.logout(
      request({ cookie: 'iqz-kb-session=refresh-1; iqz-kb-id-token=id-1' }),
      response as never,
    );

    expect(session.revoke).toHaveBeenCalledWith('refresh-1');
    expect(response.clearCookie).toHaveBeenCalledWith(
      'iqz-kb-session',
      expect.objectContaining({ path: '/api/auth' }),
    );
    expect(result.logoutUrl).toBe('http://keycloak.test/logout');
  });

  /**
   * Whether the token was actually revoked.
   *
   * The local session is over either way, because the cookie is cleared
   * either way. A token that is still live at the identity provider is
   * worth saying out loud, so the answer carries it.
   */
  it('says the refresh token was revoked when it was', async () => {
    const { controller, response, request } = controllerWithStub();

    const result = await controller.logout(
      request({ cookie: 'iqz-kb-session=refresh-1; iqz-kb-id-token=id-1' }),
      response as never,
    );

    expect(result.revoked).toBe(true);
  });

  it('says the refresh token was not revoked when the provider refused it', async () => {
    const { controller, response, request } = controllerWithStub({
      revoke: vi.fn().mockResolvedValue(false),
    } as Partial<SessionService>);

    const result = await controller.logout(
      request({ cookie: 'iqz-kb-session=refresh-1; iqz-kb-id-token=id-1' }),
      response as never,
    );

    expect(result.revoked).toBe(false);
  });

  it('clears the cookie even when the revocation failed', async () => {
    const { controller, response, request } = controllerWithStub({
      revoke: vi.fn().mockResolvedValue(false),
    } as Partial<SessionService>);

    await controller.logout(
      request({ cookie: 'iqz-kb-session=refresh-1; iqz-kb-id-token=id-1' }),
      response as never,
    );

    expect(response.clearCookie).toHaveBeenCalled();
  });

  it('records the sign-out with whether the token was revoked', async () => {
    const { controller, security, response, request } = controllerWithStub({
      revoke: vi.fn().mockResolvedValue(false),
    } as Partial<SessionService>);

    await controller.logout(
      request({ cookie: 'iqz-kb-session=refresh-1; iqz-kb-id-token=id-1' }),
      response as never,
    );

    expect((security.record as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'auth.logout',
      details: { revoked: false },
    });
  });
});
