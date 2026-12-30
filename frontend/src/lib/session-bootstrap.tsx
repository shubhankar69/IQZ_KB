import { useEffect, useState, type ReactNode } from 'react';
import { useAuthStore } from './auth-store';
import { refreshSession } from './session';
import { extractUserFromToken } from './token';

/**
 * Putting the session back at the start of the app.
 *
 * The session lives in an HttpOnly cookie, so a reload starts with
 * nothing in the SPA and everything in the browser. The API is asked
 * for an access token, and the app is entered when the answer arrives.
 *
 * Nothing is rendered until then. Rendering the app first would show
 * the sign-in page for a moment to somebody who is signed in, and the
 * route gate would send them there for good.
 */
export function SessionBootstrap({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    /**
     * A callback is being handled. The login page exchanges the code,
     * and asking for a session at the same time would rotate the
     * refresh token twice over.
     */
    const params = new URLSearchParams(window.location.search);
    if (params.get('code') || params.get('error')) {
      setReady(true);
      return;
    }

    let cancelled = false;

    void (async () => {
      const session = await refreshSession();

      if (cancelled) return;

      if (session?.accessToken) {
        const user = extractUserFromToken(session.accessToken);

        if (user) {
          useAuthStore.getState().setSession({
            user,
            accessToken: session.accessToken,
            expiresIn: session.expiresIn,
          });
        }
      }

      setReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-primary" />
      </div>
    );
  }

  return <>{children}</>;
}
