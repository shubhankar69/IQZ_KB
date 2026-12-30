import { create } from 'zustand';
import type { TokenUser } from './token';

interface AuthState {
  accessToken: string | null;
  accessTokenExpiresAt: number | null;
  user: TokenUser | null;

  /**
   * Take a session.
   *
   * The access token is the only credential the SPA holds, and it lives
   * in memory for the length of the tab. The refresh token is in an
   * HttpOnly cookie that the browser sends on its own, so no script in
   * this origin can read it (IQZ-012).
   */
  setSession: (params: {
    user: TokenUser;
    accessToken: string;
    expiresIn?: number;
  }) => void;

  /**
   * A new access token, after a refresh.
   */
  setAccessToken: (params: { accessToken: string; expiresIn?: number }) => void;

  clear: () => void;
}

const EMPTY = {
  accessToken: null,
  accessTokenExpiresAt: null,
  user: null,
};

/**
 * The auth store is the single source of truth for the session.
 *
 * It is deliberately **not** persisted. The store used to be written to
 * `localStorage` with the `persist` middleware, which put the access,
 * refresh and id tokens in a place any script in the origin could read
 * (IQZ-012). The tokens now live in the JavaScript heap for as long as
 * the tab is open and nowhere else.
 *
 * The refresh token is not here at all. It is in an HttpOnly cookie,
 * which the browser sends to the API on its own: the SPA never sees it,
 * cannot read it, and cannot leak it.
 */
export const useAuthStore = create<AuthState>()((set) => ({
  ...EMPTY,

  setSession: ({ user, accessToken, expiresIn }) =>
    set({
      user,
      accessToken,
      accessTokenExpiresAt: expiresIn ? Date.now() + expiresIn * 1000 : null,
    }),

  setAccessToken: ({ accessToken, expiresIn }) =>
    set((state) => ({
      accessToken,
      accessTokenExpiresAt: expiresIn ? Date.now() + expiresIn * 1000 : state.accessTokenExpiresAt,
    })),

  clear: () => set({ ...EMPTY }),
}));
