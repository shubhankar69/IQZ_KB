import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { BookOpen, Loader2, Lock } from 'lucide-react';
import logoUrl from '../assets/iqz-logo-on-dark-CWL6GVqv.svg?url';
import { authorizeUrl } from '../lib/keycloak';
import { useAuthStore } from '../lib/auth-store';
import { exchangeSession } from '../lib/session';
import { rememberReturnPath, takeReturnPath } from '../lib/return-path';
import { deriveCodeChallenge, generateCodeVerifier } from '../lib/pkce';
import { extractUserFromToken } from '../lib/token';
import { useTheme } from '../lib/theme';

const STATE_KEY = 'iqz-kb-oauth-state';
const VERIFIER_KEY = 'iqz-kb-pkce-verifier';
const PROCESSED_KEY = 'iqz-kb-processed-code';

const CAPABILITIES = [
  {
    title: 'Full-text search',
    detail: 'Across every client project and version.',
  },
  {
    title: 'Stack-trace matching',
    detail: 'Finds the same error across projects.',
  },
  {
    title: 'Verified fixes',
    detail: 'Backed by developer confirmations.',
  },
];

/**
 * Sign-in.
 *
 * The SPA performs the authorization-code + PKCE flow with Keycloak, but
 * it does not keep the result: the code and the verifier go to the API,
 * which exchanges them and holds the refresh token in an HttpOnly
 * cookie. What comes back is an access token, and the SPA keeps that in
 * memory for the length of the tab (IQZ-012).
 */
export function LoginPage() {
  const accessToken = useAuthStore((state) => state.accessToken);
  const setSession = useAuthStore((state) => state.setSession);
  const location = useLocation();
  const navigate = useNavigate();

  /**
   * The theme is applied here as well as in the shell.
   *
   * The theme is set by a hook on the page that carries it, and the
   * sign-in page is outside the shell: a reader whose system is dark
   * would get a bright white sign-in page and a dark app the moment
   * they were through it.
   */
  useTheme();

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Handle the OAuth callback: runs once on mount when a code is present.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const oauthError = params.get('error');

    if (oauthError) {
      setError(params.get('error_description') ?? `Authentication failed: ${oauthError}`);
      window.history.replaceState({}, document.title, '/login');
      sessionStorage.removeItem(STATE_KEY);
      sessionStorage.removeItem(VERIFIER_KEY);
      sessionStorage.removeItem(PROCESSED_KEY);
      setBusy(false);
      return;
    }

    if (!code) {
      setBusy(false);
      return;
    }

    // React StrictMode mounts twice in development. Without this guard the
    // same authorization code would be exchanged twice, and the second
    // exchange would fail.
    if (sessionStorage.getItem(PROCESSED_KEY) === code) {
      window.history.replaceState({}, document.title, '/login');
      setBusy(false);
      return;
    }

    const state = params.get('state');
    const savedState = sessionStorage.getItem(STATE_KEY);

    // The state parameter MUST be present and MUST match. A missing state
    // bypasses the check entirely, so this check is not conditional on it.
    if (!state || !savedState || state !== savedState) {
      setError('Invalid state parameter: possible CSRF attempt. Please try again.');
      sessionStorage.removeItem(STATE_KEY);
      sessionStorage.removeItem(PROCESSED_KEY);
      window.history.replaceState({}, document.title, '/login');
      setBusy(false);
      return;
    }

    // Consume the saved state: replay protection.
    sessionStorage.removeItem(STATE_KEY);

    // Mark the code as processed before the network round-trip.
    sessionStorage.setItem(PROCESSED_KEY, code);

    // Strip the auth params before any further work so they do not end up
    // in the browser history or as a referrer.
    window.history.replaceState({}, document.title, '/login');

    const verifier = sessionStorage.getItem(VERIFIER_KEY);
    if (!verifier) {
      setError('Sign-in failed: the PKCE verifier is missing. Please try again.');
      sessionStorage.removeItem(PROCESSED_KEY);
      setBusy(false);
      return;
    }

    void (async () => {
      try {
        const session = await exchangeSession(code, verifier);

        const user = extractUserFromToken(session.accessToken);
        if (!user) {
          throw new Error('Could not read the user profile from the token.');
        }

        setSession({
          user,
          accessToken: session.accessToken,
          expiresIn: session.expiresIn,
        });

        // Consume the verifier. Keeping it would let the same code be
        // replayed, which is exactly what PKCE exists to prevent.
        sessionStorage.removeItem(VERIFIER_KEY);
        sessionStorage.removeItem(PROCESSED_KEY);

        // The tokens live in this tab's memory, so the app has to be
        // entered without a reload: a full page load would throw the
        // session away again.
        navigate(takeReturnPath(), { replace: true });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Sign-in failed. Please try again.',
        );
        sessionStorage.removeItem(PROCESSED_KEY);
        setBusy(false);
      }
    })();
  }, [setSession, navigate]);

  async function handleLogin() {
    if (busy) return;

    setBusy(true);
    setError(null);

    // The round trip to Keycloak is a full page load, so the page the
    // user came from has to be remembered across it.
    rememberReturnPath((location.state as { from?: string } | null)?.from ?? '/');

    const state = crypto.randomUUID();
    sessionStorage.setItem(STATE_KEY, state);

    let codeChallenge: string;
    try {
      const verifier = generateCodeVerifier();
      sessionStorage.setItem(VERIFIER_KEY, verifier);
      codeChallenge = await deriveCodeChallenge(verifier);
    } catch {
      // Web Crypto unavailable (insecure context). Refuse to start the flow
      // rather than silently falling back to a non-PKCE exchange.
      setError('Sign-in failed: a secure context is required.');
      setBusy(false);
      return;
    }

    window.location.href = authorizeUrl(state, codeChallenge);
  }

  if (accessToken) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="flex min-h-screen bg-background">
      <aside className="relative hidden overflow-hidden bg-brand-panel lg:flex lg:w-[46%] xl:w-[50%]">
        <div className="brand-grid absolute inset-0" aria-hidden="true" />

        <div className="relative z-10 flex w-full flex-col p-10 xl:p-14">
          <div className="flex items-center gap-2.5">
            <img
              src={logoUrl}
              alt="IQZ Systems"
              className="h-14 w-auto select-none"
              draggable="false"
              onDragStart={(event) => event.preventDefault()}
            />
          </div>

          <div className="my-auto max-w-lg py-16">
            <p className="text-2xs font-semibold tracking-[0.12em] text-white/40 uppercase">
              Internal developer knowledge base
            </p>
            <h1 className="mt-4 text-3xl font-semibold leading-[1.15] tracking-tight text-white">
              Every known issue, with the fix that actually worked.
            </h1>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-white/55">
              Search across every client project before you start debugging. Whatever you solve,
              write it up: the next developer finds it in seconds.
            </p>
          </div>

          <dl className="divide-y divide-white/10 border-y border-white/10">
            {CAPABILITIES.map((capability) => (
              <div key={capability.title} className="flex items-baseline gap-6 py-3">
                <dt className="w-40 shrink-0 text-xs font-medium text-white/85">
                  {capability.title}
                </dt>
                <dd className="text-xs text-white/45">{capability.detail}</dd>
              </div>
            ))}
          </dl>
        </div>
      </aside>

      <main className="flex flex-1 items-center justify-center bg-background p-6 sm:p-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <span className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-primary/10 text-primary">
              <BookOpen className="h-4 w-4" />
            </span>
            <span className="text-[0.9375rem] font-semibold tracking-tight text-foreground">
              IQZ <span className="font-normal text-muted-foreground">KB</span>
            </span>
          </div>

          <div className="rounded-card border border-border bg-card p-6 shadow-sm">
            <h2 className="text-sm font-semibold text-foreground">Sign in</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Use your IQZ account to access the knowledge base.
            </p>

            {error && (
              <div className="mt-4 rounded-card border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleLogin()}
              disabled={busy}
              className="mt-5 inline-flex h-9 w-full items-center justify-center gap-2 rounded-control bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition-colors duration-100 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Redirecting to sign in…
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5" />
                  Continue with SSO
                </>
              )}
            </button>
          </div>

          <p className="mt-6 text-2xs leading-relaxed text-muted-foreground">
            Access is limited to IQZ staff. All searches are logged for audit purposes.
          </p>
        </div>
      </main>
    </div>
  );
}
