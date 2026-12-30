import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { AuthMeResponse } from '@iqz-kb/shared';
import { api } from './api';
import { endSession, refreshSession } from './session';
import { useAuthStore } from './auth-store';
import { announceSignOut } from './sign-out-bus';
import { queryKeys } from './query-keys';
import { decodeJwtPayload } from './token';

interface Session {
  user: AuthMeResponse['user'] | null;
  clients: AuthMeResponse['clients'];
  loading: boolean;
  logout: () => void;
}

/**
 * The state of the access token.
 *
 *   valid:    comfortably in date
 *   expiring: close enough to expiry that the session should be refreshed
 *   expired:  past its expiry
 */
type TokenState = 'valid' | 'expiring' | 'expired';

/** Refresh this long before the token expires, so nothing visibly stalls. */
const REFRESH_WINDOW_MS = 60_000;

/**
 * Track the access token's state.
 *
 * The expiry has to be observed by a timer, not just read during render.
 * React does not re-render on its own, so a token that expires while the
 * tab sits idle would otherwise stay "valid" in the component's eyes until
 * something else happened to trigger a render, and by then the route gate
 * is showing a spinner with no refresh scheduled.
 */
export function useTokenState(accessToken: string | null): TokenState {
  const [state, setState] = useState<TokenState>(() => stateOf(accessToken));

  useEffect(() => {
    if (!accessToken) {
      setState('valid');
      return;
    }

    const check = () => setState(stateOf(accessToken));
    check();

    const claims = decodeJwtPayload(accessToken);
    const exp = typeof claims?.exp === 'number' ? claims.exp * 1000 : null;

    // Without an `exp` claim there is nothing to schedule against; the
    // check above is all there is.
    if (!exp) return;

    // Wake up when the refresh window opens, and again when the token is
    // actually due to expire.
    const untilRefresh = Math.max(0, exp - REFRESH_WINDOW_MS - Date.now());
    const untilExpiry = Math.max(0, exp - Date.now()) + 50;

    const refreshTimer = window.setTimeout(check, untilRefresh);
    const expiryTimer = window.setTimeout(check, untilExpiry);

    return () => {
      window.clearTimeout(refreshTimer);
      window.clearTimeout(expiryTimer);
    };
  }, [accessToken]);

  return state;
}

function stateOf(accessToken: string | null): TokenState {
  if (!accessToken) return 'valid';

  const claims = decodeJwtPayload(accessToken);
  const exp = typeof claims?.exp === 'number' ? claims.exp * 1000 : null;

  if (!exp) return 'valid';
  if (Date.now() >= exp) return 'expired';
  if (exp - Date.now() <= REFRESH_WINDOW_MS) return 'expiring';

  return 'valid';
}

/**
 * The current session.
 *
 * The role shown in the UI comes from the API, not from the token, because
 * the API is what actually enforces it.
 */
export function useSession(): Session {
  const accessToken = useAuthStore((state) => state.accessToken);
  const tokenUser = useAuthStore((state) => state.user);
  const clear = useAuthStore((state) => state.clear);

  const query = useQuery({
    queryKey: queryKeys.me(),
    queryFn: () => api.me(),
    enabled: Boolean(accessToken),
    staleTime: 60_000,
    retry: false,
  });

  /**
   * Sign out.
   *
   * The API revokes the refresh token and clears the cookie, and Keycloak
   * keeps its own SSO session in a browser cookie, so the next "Continue
   * with SSO" is silently re-authenticated by Keycloak as whoever signed
   * in last: the user lands straight back in, with the previous account's
   * role. The SSO session has to be ended at Keycloak too, which means
   * the browser has to go there.
   *
   * The revocation is best effort. If the API cannot be reached there is
   * nothing to revoke it with, and the sign-out goes as far as it can:
   * this tab is signed out, and the browser goes to the sign-in page.
   */
  const logout = useCallback(async () => {
    // Clear locally first, so nothing is sent with a stale token while
    // the browser is on its way to Keycloak.
    clear();

    // The other tabs of this browser have to hear about it too: they hold
    // an access token that would otherwise stay good until it expires.
    announceSignOut();

    const logoutUrl = await endSession();

    window.location.href = logoutUrl ?? '/login';
  }, [clear]);

  return {
    // The API is authoritative for the role and client access. The token
    // only fills the gap before /me returns.
    user:
      query.data?.user ??
      (tokenUser ? { ...tokenUser, clientIds: [] as string[] } : null),
    clients: query.data?.clients ?? [],
    loading: !accessToken || query.isLoading,
    logout,
  };
}

/**
 * Route gate.
 *
 * Without an access token the user is sent to the login page. With an
 * expired token the session is refreshed once before the app renders, so
 * a returning user never sees a flash of the signed-out UI, and never
 * sees a spinner that never resolves.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const accessToken = useAuthStore((state) => state.accessToken);
  const clear = useAuthStore((state) => state.clear);
  const location = useLocation();

  const tokenState = useTokenState(accessToken);

  useEffect(() => {
    if (!accessToken || tokenState === 'valid') return;

    let cancelled = false;

    void refreshSession().then((session) => {
      if (cancelled) return;

      if (session?.accessToken) {
        useAuthStore.getState().setAccessToken(session);
        return;
      }

      // A failed refresh only ends the session if the token was actually
      // unusable. Inside the refresh window there is still time left, so the
      // next attempt can still recover.
      if (tokenState === 'expired') clear();
    });

    return () => {
      cancelled = true;
    };
  }, [accessToken, tokenState, clear]);

  if (!accessToken) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (tokenState === 'expired') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-primary" />
      </div>
    );
  }

  return <>{children}</>;
}
