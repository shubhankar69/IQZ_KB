import { fakeLogger } from '../../common/testing/log-doubles';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../config/configuration';
import { SessionGrantError, SessionService } from './session.service';

/**
 * The Keycloak grants the session routes use.
 *
 * The rule under test is the rotation: the realm issues a new refresh
 * token and revokes the old one, so a refresh token that was copied
 * stops working at the first refresh. A response without a new refresh
 * token means the old one was consumed and there is nothing to replace
 * it with, so the session is over.
 */

const CONFIG = {
  keycloak: {
    baseUrl: 'http://localhost:8080',
    realm: 'dev-realm',
    clientId: 'iqz-kb-web',
    issuer: 'http://localhost:8080/realms/dev-realm',
    jwksUri: 'http://localhost:8080/realms/dev-realm/protocol/openid-connect/certs',
    expectedAudience: 'iqz-kb-web',
    tokenEndpoint: 'http://localhost:8080/realms/dev-realm/protocol/openid-connect/token',
    revocationEndpoint:
      'http://localhost:8080/realms/dev-realm/protocol/openid-connect/revoke',
    endSessionEndpoint:
      'http://localhost:8080/realms/dev-realm/protocol/openid-connect/logout',
  },
  appPublicUrl: 'http://localhost:5173',
  session: {
    cookieName: 'iqz-kb-session',
    cookiePath: '/api/auth',
    cookieSecure: true,
    cookieSameSite: 'strict',
    redirectUri: 'http://localhost:5173/login',
  },
} as unknown as AppConfig;

function serviceWithFetch(payload: unknown, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  });

  vi.stubGlobal('fetch', fetchMock);

  return { service: new SessionService(CONFIG, fakeLogger()), fetchMock };
}

describe('the session grants', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exchanges a code for tokens', async () => {
    const { service, fetchMock } = serviceWithFetch({
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      id_token: 'id-1',
      expires_in: 300,
      refresh_expires_in: 1800,
    });

    const grant = await service.exchangeCode('the-code', 'the-verifier');

    expect(grant.accessToken).toBe('access-1');
    expect(grant.refreshToken).toBe('refresh-1');
    expect(grant.idToken).toBe('id-1');
    expect(grant.refreshExpiresIn).toBe(1800);

    // The code is exchanged against the callback the browser was sent to.
    const body = new URLSearchParams(fetchMock.mock.calls[0][1].body);
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code_verifier')).toBe('the-verifier');
    expect(body.get('redirect_uri')).toBe('http://localhost:5173/login');
  });

  it('refuses a code that Keycloak will not accept', async () => {
    const { service } = serviceWithFetch(
      { error: 'invalid_grant', error_description: 'PKCE verification failed' },
      400,
    );

    await expect(service.exchangeCode('the-code', 'the-verifier')).rejects.toBeInstanceOf(
      SessionGrantError,
    );
  });

  it('keeps the rotated refresh token', async () => {
    const { service } = serviceWithFetch({
      access_token: 'access-2',
      refresh_token: 'refresh-2',
      expires_in: 300,
    });

    const grant = await service.refresh('refresh-1');

    expect(grant.refreshToken).toBe('refresh-2');
  });

  it('ends the session when the realm does not rotate the token', async () => {
    const { service } = serviceWithFetch({
      access_token: 'access-2',
      expires_in: 300,
    });

    // No refresh token in the answer means the old one was consumed and
    // there is nothing to replace it with.
    await expect(service.refresh('refresh-1')).rejects.toBeInstanceOf(SessionGrantError);
  });

  it('revokes a token', async () => {
    const { service, fetchMock } = serviceWithFetch({});

    await service.revoke('refresh-1');

    const body = new URLSearchParams(fetchMock.mock.calls[0][1].body);
    expect(body.get('token')).toBe('refresh-1');
    expect(body.get('token_type_hint')).toBe('refresh_token');
  });

  /**
   * Whether the token was revoked.
   *
   * The answer used to say nothing, and the failure was swallowed: the
   * caller cleared the cookie and told the user they had signed out,
   * while the refresh token was still live at the identity provider. The
   * user believed a sign-out that had not happened, and anybody holding
   * a copy of the token could still use it.
   */
  it('says the token was revoked when the provider says so', async () => {
    const { service } = serviceWithFetch({});

    await expect(service.revoke('refresh-1')).resolves.toBe(true);
  });

  it('says the token was not revoked when the provider refuses', async () => {
    const { service } = serviceWithFetch({}, 500);

    await expect(service.revoke('refresh-1')).resolves.toBe(false);
  });

  it('says the token was not revoked when the provider cannot be reached', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));

    vi.stubGlobal('fetch', fetchMock);

    const service = new SessionService(CONFIG, fakeLogger());

    await expect(service.revoke('refresh-1')).resolves.toBe(false);
  });

  it('ends the SSO session with the id token, not the refresh token', async () => {
    const { service } = serviceWithFetch({});

    const url = new URL(service.endSessionUrl('id-1'));

    expect(url.searchParams.get('id_token_hint')).toBe('id-1');
    expect(url.searchParams.get('client_id')).toBe('iqz-kb-web');
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe(
      'http://localhost:5173/login',
    );
  });
});
