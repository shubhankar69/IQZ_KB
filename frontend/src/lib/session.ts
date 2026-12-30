import axios from 'axios';

/**
 * The session, from the SPA's side.
 *
 * The refresh token is in an HttpOnly cookie that the API sets. The
 * browser sends it on its own, so this module never sees it, and there
 * is nothing here for a script in the origin to steal (IQZ-012).
 *
 * What the SPA holds is an access token, in memory, for the length of
 * the tab. A new one is fetched from the API when the old one is about
 * to expire, or when a request comes back with a 401.
 */

/**
 * The session routes have their own client.
 *
 * They are not application routes: they are authenticated by the cookie
 * rather than by a bearer token, so they must not carry one, and they
 * have to send the cookie, which means credentials.
 */
const sessionHttp = axios.create({
  baseURL: '/api/auth/session',
  headers: { 'Content-Type': 'application/json' },
  timeout: 15_000,
  withCredentials: true,
});

interface SessionTokens {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

/**
 * One refresh at a time.
 *
 * The realm rotates the refresh token, so two refreshes with the same
 * cookie would race: one would succeed and the other would be refused
 * for using a token that has already been used. The promise is shared
 * instead, so the burst becomes one request.
 */
let pendingRefresh: Promise<SessionTokens | null> | null = null;

/**
 * Exchange the authorization code for a session.
 *
 * The API does the exchange at Keycloak and keeps the refresh token.
 * The SPA gets the access token and the cookie it cannot read.
 */
export async function exchangeSession(
  code: string,
  codeVerifier: string,
): Promise<SessionTokens> {
  const response = await sessionHttp.post<SessionTokens>('', {
    code,
    codeVerifier,
  });

  return response.data;
}

/**
 * A new access token, from the cookie.
 *
 * Returns null when there is no session: the cookie is missing, or the
 * session has ended. A refusal is not an error the caller has to
 * handle, it is the answer "there is nothing here".
 */
export async function refreshSession(): Promise<SessionTokens | null> {
  if (pendingRefresh) return pendingRefresh;

  pendingRefresh = (async () => {
    try {
      const response = await sessionHttp.post<SessionTokens>('/refresh');
      return response.data;
    } catch {
      return null;
    } finally {
      pendingRefresh = null;
    }
  })();

  return pendingRefresh;
}

/**
 * End the session.
 *
 * The API revokes the refresh token and clears the cookie, and answers
 * with the URL that ends the SSO session at Keycloak. The browser has
 * to be sent there for that to happen, so the URL comes back to the
 * caller.
 */
export async function endSession(): Promise<string | null> {
  try {
    const response = await sessionHttp.post<{ logoutUrl: string }>('/logout');
    return response.data.logoutUrl;
  } catch {
    return null;
  }
}
