import axios, { AxiosHeaders, type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { useAuthStore } from './auth-store';
import { refreshSession } from './session';
import { getShareToken } from './share-token';

/**
 * The HTTP client.
 *
 * The SPA holds an access token and sends it as a bearer token. On a 401 the
 * client asks the API for a new one and replays the original request.
 *
 * This module is transport only: it attaches the token, handles the one
 * retry, and lets the failure through. Where a token comes from lives in
 * `session.ts`.
 */
export const http = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
  timeout: 15_000,
});

http.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  /**
   * The share link's token, while a shared article is open.
   *
   * It is a header rather than a query parameter so that it does not end
   * up in a server's access log. The API opens one article to a request
   * that carries it and ignores it for everything else.
   */
  const shareToken = getShareToken();
  if (shareToken) {
    config.headers.set('X-Share-Token', shareToken);
  }

  return config;
});

interface RetriableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
}

http.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as RetriableConfig | undefined;

    if (error.response?.status === 401 && original && !original._retried) {
      original._retried = true;

      /**
       * A new access token comes from the session cookie, which the
       * browser sends on its own. The refresh is coalesced, so a burst
       * of 401s turns into one request rather than one per call.
       */
      const session = await refreshSession();

      if (session?.accessToken) {
        useAuthStore.getState().setAccessToken(session);

        // Rebuild the headers as an AxiosHeaders instance so the retry
        // carries the new token even if the original config had a plain
        // object.
        original.headers = AxiosHeaders.from(original.headers ?? {});
        original.headers.set('Authorization', `Bearer ${session.accessToken}`);
        return http(original);
      }

      // The session is genuinely over. Clear it and send the user back to
      // the login page.
      useAuthStore.getState().clear();
      if (!window.location.pathname.startsWith('/login')) {
        window.location.href = '/login';
      }
    }

    return Promise.reject(error);
  },
);
