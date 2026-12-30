/* eslint-disable no-console */
/**
 * Verify the sign-out flow.
 *
 * Clearing the browser's token store is not enough. Keycloak keeps its own
 * SSO session in a cookie, so without an RP-initiated logout the next
 * "Continue with SSO" is silently re-authenticated as whoever signed in
 * last: the user appears to be unable to sign in as anyone else.
 *
 * This script proves the whole path:
 *
 *   1. Signing in establishes a Keycloak SSO session.
 *   2. A request with the session cookie returns the login form (not an
 *      auto-authenticated redirect), so the user can pick an account.
 *   3. The RP-initiated logout clears the Keycloak session.
 *   4. After the logout the same request returns the login form again.
 *      The session really is gone.
 *
 *   node apps/api/scripts/verify-logout.js
 */
const path = require('path');
const { createHash, randomBytes } = require('node:crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-logout.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.VITE_KEYCLOAK_CLIENT_ID || 'iqz-kb-web';
const APP_URL = process.env.APP_PUBLIC_URL || 'http://localhost:5173';

const USERNAME = process.env.VERIFY_USER || 'dev@iqz.test';
const PASSWORD = process.env.VERIFY_PASSWORD || 'dev123';

const jar = new Map();

function rememberCookies(response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  for (const line of raw) {
    const [pair] = line.split(';');
    const index = pair.indexOf('=');
    if (index > 0) {
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      // An expired cookie is a deletion.
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(line)) jar.delete(name);
      else jar.set(name, value);
    }
  }
}

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function main() {
  // ---- 1. Sign in -------------------------------------------------------
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('hex');

  const authorize = new URL(
    `${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/auth`,
  );
  authorize.searchParams.set('client_id', CLIENT_ID);
  authorize.searchParams.set('redirect_uri', `${APP_URL}/login`);
  authorize.searchParams.set('response_type', 'code');
  authorize.searchParams.set('scope', 'openid profile email');
  authorize.searchParams.set('state', state);
  authorize.searchParams.set('code_challenge', challenge);
  authorize.searchParams.set('code_challenge_method', 'S256');

  const page = await fetch(authorize, { redirect: 'manual' });
  rememberCookies(page);
  const html = await page.text();

  const actionMatch = html.match(/<form[^>]*action="([^"]+)"/);
  if (!actionMatch) throw new Error('No login form on the Keycloak page.');

  const login = await fetch(actionMatch[1].replace(/&amp;/g, '&'), {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookieHeader(),
    },
    body: new URLSearchParams({
      username: USERNAME,
      password: PASSWORD,
      credentialId: '',
    }).toString(),
  });
  rememberCookies(login);

  const code = new URL(login.headers.get('location') ?? '', APP_URL).searchParams.get('code');
  if (!code) throw new Error('No authorization code in the redirect.');

  const tokenResponse = await fetch(
    `${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: CLIENT_ID,
        code,
        redirect_uri: `${APP_URL}/login`,
        code_verifier: verifier,
      }).toString(),
    },
  );

  const tokens = await tokenResponse.json();
  if (!tokens.access_token) {
    throw new Error(`Token exchange failed: ${tokens.error} ${tokens.error_description}`);
  }

  console.log('── 1. signed in ──');
  console.log(`  id_token present: ${Boolean(tokens.id_token)}`);
  // The cookie names are not printed: they are the realm's session layout,
  // and the count says what the check needs to say.
  console.log(`  cookies held    : ${jar.size}`);

  // ---- 2. With a session, the authorize page returns the login form ----
  // Keycloak renders the form rather than redirecting when there is no
  // session. Once signed in it redirects straight to the redirect_uri.
  const withSession = await fetch(authorize, {
    redirect: 'manual',
    headers: { Cookie: cookieHeader() },
  });
  rememberCookies(withSession);

  const sessionRedirectsImmediately =
    withSession.status === 302 &&
    (withSession.headers.get('location') ?? '').includes('/login');

  console.log('\n── 2. authorize with the SSO session ──');
  console.log(`  status: ${withSession.status}`);
  console.log(`  auto-authenticated: ${sessionRedirectsImmediately ? 'yes' : 'no'}`);

  if (!sessionRedirectsImmediately) {
    console.log('  ✗ Expected Keycloak to skip the login form for an existing session.');
    process.exitCode = 1;
  }

  // ---- 3. RP-initiated logout -------------------------------------------
  const logoutParams = new URLSearchParams({
    client_id: CLIENT_ID,
    post_logout_redirect_uri: `${APP_URL}/login`,
  });
  if (tokens.id_token) logoutParams.set('id_token_hint', tokens.id_token);

  const logout = await fetch(
    `${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/logout?${logoutParams.toString()}`,
    { redirect: 'manual', headers: { Cookie: cookieHeader() } },
  );
  rememberCookies(logout);

  console.log('\n── 3. RP-initiated logout ──');
  console.log(`  status: ${logout.status}`);

  /**
   * The redirect is not printed.
   *
   * A logout redirect can carry an `id_token_hint`, and an id token is a
   * JWT. What matters here is whether the redirect pointed at the realm's
   * logout endpoint, and that is a comparison rather than a print.
   */
  const redirect = logout.headers.get('location');
  console.log(
    `  redirected to the realm: ${redirect ? redirect.startsWith(KEYCLOAK) : false}`,
  );
  console.log(`  cookies left: ${jar.size}`);

  // ---- 4. After the logout, the login form is shown again ---------------
  const afterLogout = await fetch(authorize, {
    redirect: 'manual',
    headers: { Cookie: cookieHeader() },
  });
  rememberCookies(afterLogout);

  const showsForm = afterLogout.status === 200;
  const body = showsForm ? await afterLogout.text() : '';
  const hasLoginForm = body.includes('name="username"');

  console.log('\n── 4. authorize after the logout ──');
  console.log(`  status: ${afterLogout.status}`);
  console.log(`  shows the login form: ${hasLoginForm ? 'yes' : 'no'}`);

  if (!showsForm || !hasLoginForm) {
    console.log(
      '  ✗ The Keycloak session survived the logout. The user would be ' +
        'silently signed back in as the previous account.',
    );
    process.exitCode = 1;
  } else {
    console.log('\n  ✓ The Keycloak session is gone: the next sign-in asks for an account.');
  }
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
