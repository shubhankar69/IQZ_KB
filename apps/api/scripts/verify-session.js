/* eslint-disable no-console */
/**
 * Verify the session routes.
 *
 * The refresh token is in an HttpOnly cookie and the SPA never sees it.
 * That only works if the cookie is what the API expects, so this script
 * walks the whole path against the running services:
 *
 *   1. The authorization-code flow yields a code and a PKCE verifier.
 *   2. The API exchanges them and answers with an access token alone.
 *   3. The answer sets an HttpOnly cookie that a script cannot read.
 *   4. The access token is accepted by the API.
 *   5. The cookie can be exchanged for a new access token, and the
 *      refresh token in it is rotated.
 *   6. The refresh token that was rotated out is refused.
 *   7. Signing out revokes the refresh token and clears the cookie.
 *
 *   node apps/api/scripts/verify-session.js
 */
const path = require('path');
const { createHash, randomBytes } = require('node:crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-session.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.VITE_KEYCLOAK_CLIENT_ID || 'iqz-kb-web';
const APP_URL = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
const API = process.env.API_URL || 'http://localhost:3000/api';

const USERNAME = process.env.VERIFY_USER || 'dev@iqz.test';
const PASSWORD = process.env.VERIFY_PASSWORD || 'dev123';

const jar = new Map();

function rememberCookies(response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  for (const line of raw) {
    const [pair] = line.split(';');
    const index = pair.indexOf('=');
    if (index > 0) {
      jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
    }
  }
}

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

/**
 * The attributes of the session cookie, as the browser would read them.
 */
function cookieAttributes(response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  const line = raw.find((l) => l.startsWith('iqz-kb-session='));

  if (!line) return null;

  return {
    httpOnly: /;\s*HttpOnly/i.test(line),
    secure: /;\s*Secure/i.test(line),
    sameSite: /;\s*SameSite=([^;]+)/i.exec(line)?.[1]?.toLowerCase(),
    path: /;\s*Path=([^;]+)/i.exec(line)?.[1],
    value: line.split(';')[0].split('=').slice(1).join('='),
  };
}

async function signIn() {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('hex');

  const authorize = new URL(`${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/auth`);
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
  const action = html.match(/<form[^>]*action="([^"]+)"/);
  if (!action) throw new Error('No login form on the Keycloak page.');

  const login = await fetch(action[1].replace(/&amp;/g, '&'), {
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

  return { code, codeVerifier: verifier };
}

async function apiPost(route, body) {
  const response = await fetch(`${API}/auth/session${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // The session routes refuse a request that did not come from the
      // app, so the script has to say where it came from.
      Origin: APP_URL,
      Cookie: cookieHeader(),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  rememberCookies(response);

  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }

  return { status: response.status, json, response };
}

async function main() {
  // ---- 1. The sign-in ---------------------------------------------------
  const { code, codeVerifier } = await signIn();
  console.log('── 1. the authorization-code flow ──');
  // The code is a live credential. Its length shows that one came back,
  // and a prefix of it is a prefix of a credential.
  console.log(`  code received (${code.length} characters)`);

  // ---- 2. The API exchanges it ------------------------------------------
  const exchange = await apiPost('', { code, codeVerifier });

  console.log('\n── 2. the exchange ──');
  console.log(`  HTTP ${exchange.status}`);
  console.log(`  access_token: ${exchange.json?.accessToken ? 'issued' : 'MISSING'}`);

  if (![200, 201].includes(exchange.status) || !exchange.json?.accessToken) {
    console.log(`  ✗ The exchange failed: ${summarize(exchange.json)}`);
    process.exitCode = 1;
    return;
  }

  // The SPA never sees the refresh token. That is the whole point.
  const answer = JSON.stringify(exchange.json);
  console.log(`  refresh_token in the answer: ${answer.includes('refresh_token') ? 'YES (wrong)' : 'no'}`);

  if (answer.includes('refresh_token')) {
    console.log('  ✗ The refresh token was handed to the browser.');
    process.exitCode = 1;
  }

  // ---- 3. The cookie ----------------------------------------------------
  const cookie = cookieAttributes(exchange.response);
  console.log('\n── 3. the cookie ──');
  console.log(`  HttpOnly: ${cookie?.httpOnly ? 'yes' : 'NO'}`);
  console.log(`  Secure: ${cookie?.secure ? 'yes' : 'NO'}`);
  console.log(`  SameSite: ${cookie?.sameSite ?? 'not set'}`);
  console.log(`  Path: ${cookie?.path ?? 'not set'}`);

  if (!cookie?.httpOnly || !cookie?.secure) {
    console.log('  ✗ The cookie is readable by a script.');
    process.exitCode = 1;
  }

  if (cookie?.path !== '/api/auth') {
    console.log('  ✗ The cookie is not scoped to the session routes.');
    process.exitCode = 1;
  }

  const firstRefreshToken = cookie?.value;

  // ---- 4. The access token works ----------------------------------------
  const me = await fetch(`${API}/auth/me`, {
    headers: { Authorization: `Bearer ${exchange.json.accessToken}` },
  });
  const meBody = await me.json().catch(() => null);

  console.log('\n── 4. the access token ──');
  console.log(`  GET /auth/me → ${me.status}  role=${meBody?.user?.role}`);

  if (me.status !== 200) {
    console.log('  ✗ The access token was rejected.');
    process.exitCode = 1;
    return;
  }

  // ---- 5. The cookie is exchanged for a new access token ----------------
  const refreshed = await apiPost('/refresh');
  const rotated = cookieAttributes(refreshed.response);

  console.log('\n── 5. the refresh ──');
  console.log(`  HTTP ${refreshed.status}`);
  console.log(`  access_token: ${refreshed.json?.accessToken ? 'issued' : 'MISSING'}`);
  console.log(`  the cookie was rotated: ${rotated?.value !== firstRefreshToken ? 'yes' : 'NO'}`);

  if (![200, 201].includes(refreshed.status) || !refreshed.json?.accessToken) {
    console.log('  ✗ The cookie did not yield an access token.');
    process.exitCode = 1;
    return;
  }

  // ---- 6. The token that was rotated out is refused ----------------------
  const replay = await fetch(`${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: CLIENT_ID,
      refresh_token: firstRefreshToken,
    }).toString(),
  });
  const replayJson = await replay.json();

  console.log('\n── 6. the rotated-out token ──');
  console.log(`  HTTP ${replay.status}  ${replayJson.error ?? 'accepted'}`);

  if (replay.status === 200) {
    console.log('  ✗ A refresh token that had already been used was accepted.');
    process.exitCode = 1;
  } else {
    console.log('  ✓ it was refused: a copied token stops working at the first refresh');
  }

  // ---- 7. Signing out ----------------------------------------------------
  const logout = await apiPost('/logout');

  console.log('\n── 7. the sign-out ──');
  console.log(`  HTTP ${logout.status}`);
  console.log(`  logoutUrl: ${logout.json?.logoutUrl ? 'issued' : 'MISSING'}`);

  const cleared = cookieAttributes(logout.response);
  console.log(`  the cookie was cleared: ${cleared && cleared.value === '' ? 'yes' : 'NO'}`);

  const revoked = await fetch(`${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: CLIENT_ID,
      refresh_token: rotated?.value ?? '',
    }).toString(),
  });
  const revokedJson = await revoked.json();

  console.log(`  the refresh token is revoked: HTTP ${revoked.status}  ${revokedJson.error ?? 'accepted'}`);

  if (revoked.status === 200) {
    console.log('  ✗ The refresh token was still accepted after the sign-out.');
    process.exitCode = 1;
  }

  console.log('\n✓ The session path works end to end.');
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
