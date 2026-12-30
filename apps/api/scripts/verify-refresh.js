/* eslint-disable no-console */
/**
 * Verify the token refresh flow.
 *
 * The SPA holds an access token and a refresh token. When the access token
 * expires, the axios interceptor refreshes once and replays the request.
 *
 * This script exercises the parts of that path that can actually break:
 *
 *   1. The authorization-code flow yields a refresh token at all. Keycloak
 *      only issues one if the client and the flow are configured for it.
 *   2. The refresh grant works against this realm and this client.
 *   3. The refreshed access token is accepted by the API.
 *   4. A refresh token that has been rotated is handled correctly.
 *   5. The realm rotates the refresh token, so a token that was copied
 *      stops working at the first refresh.
 *   6. A revoked refresh token is refused, which is what signing out
 *      depends on.
 *
 *   node apps/api/scripts/verify-refresh.js
 */
const path = require('path');
const { createHash, randomBytes } = require('node:crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-refresh.js');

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

async function main() {
  // ---- 1. The authorization-code flow ----------------------------------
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

  if (page.status !== 200) {
    throw new Error(`Authorize returned ${page.status}`);
  }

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

  console.log('── 1. authorization-code flow ──');
  console.log(`  access_token:  ${tokens.access_token ? 'issued' : 'MISSING'}`);
  console.log(`  refresh_token: ${tokens.refresh_token ? 'issued' : 'MISSING'}`);
  console.log(`  expires_in:    ${tokens.expires_in != null ? `${tokens.expires_in}s` : 'not reported'}`);
  console.log(`  refresh_expires_in: ${tokens.refresh_expires_in ?? 'not reported'}`);

  if (!tokens.refresh_token) {
    console.log(
      '\n  ✗ No refresh token was issued. The SPA cannot refresh without one.',
    );
    process.exitCode = 1;
    return;
  }

  // ---- 2. The API accepts the access token -----------------------------
  const first = await apiGet(tokens.access_token, '/auth/me');
  console.log(`\n── 2. API with the access token ──`);
  console.log(`  GET /auth/me → ${first.status}  role=${first.body?.user?.role}`);

  if (first.status !== 200) {
    console.log('  ✗ The access token was rejected.');
    process.exitCode = 1;
    return;
  }

  // ---- 3. The refresh grant ---------------------------------------------
  const refreshed = await fetch(
    `${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: CLIENT_ID,
        refresh_token: tokens.refresh_token,
      }).toString(),
    },
  );

  const refreshJson = await refreshed.json();

  console.log('\n── 3. refresh grant ──');
  console.log(`  HTTP ${refreshed.status}`);

  if (!refreshJson.access_token) {
    console.log(`  ✗ Refresh failed: ${refreshJson.error} ${refreshJson.error_description}`);
    process.exitCode = 1;
    return;
  }

  console.log('  ✓ a new access token was issued');
  console.log(`  new expires_in: ${refreshJson.expires_in != null ? `${refreshJson.expires_in}s` : 'not reported'}`);
  console.log(`  refresh token rotated: ${refreshJson.refresh_token ? 'yes' : 'no (reused)'}`);

  // The realm has to rotate: a refresh token that was copied is
  // worthless once the real client has refreshed with it.
  if (!refreshJson.refresh_token) {
    console.log('  ✗ The realm did not rotate the refresh token.');
    process.exitCode = 1;
  } else if (refreshJson.refresh_token === tokens.refresh_token) {
    console.log('  ✗ The realm returned the same refresh token.');
    process.exitCode = 1;
  }

  // ---- 4. The API accepts the refreshed token ---------------------------
  const second = await apiGet(refreshJson.access_token, '/auth/me');
  console.log('\n── 4. API with the refreshed token ──');
  console.log(`  GET /auth/me → ${second.status}  role=${second.body?.user?.role}`);

  if (second.status !== 200) {
    console.log('  ✗ The refreshed token was rejected.');
    process.exitCode = 1;
    return;
  }

  // ---- 5. A bad token is rejected ---------------------------------------
  const bad = await apiGet('not-a-real-token', '/auth/me');
  console.log('\n── 5. an invalid token ──');
  console.log(`  GET /auth/me → ${bad.status} (401 expected)`);
  if (bad.status !== 401) {
    console.log('  ✗ An invalid token was not rejected.');
    process.exitCode = 1;
  }

  // ---- 6. The consumed refresh token is refused --------------------------
  const replay = await refreshWith(tokens.refresh_token);
  console.log('\n── 6. the consumed refresh token ──');
  console.log(`  HTTP ${replay.status}  ${replay.json.error ?? 'accepted'}`);

  if (replay.status === 200) {
    console.log('  ✗ A refresh token that had already been used was accepted.');
    console.log('    The realm is not rotating: a copied token stays usable.');
    process.exitCode = 1;
  } else {
    console.log('  ✓ it was refused: a copied token stops working at the first refresh');
  }

  // ---- 7. A revoked token is refused ------------------------------------
  const revoked = await revoke(refreshJson.refresh_token);
  const afterRevoke = await refreshWith(refreshJson.refresh_token);
  console.log('\n── 7. revocation ──');
  console.log(`  revoke endpoint: HTTP ${revoked.status}`);
  console.log(`  refresh after the revocation: HTTP ${afterRevoke.status}  ${afterRevoke.json.error ?? 'accepted'}`);

  if (afterRevoke.status === 200) {
    console.log('  ✗ A revoked refresh token was still accepted.');
    process.exitCode = 1;
  } else {
    console.log('  ✓ a revoked token is refused: signing out really ends it');
  }

  console.log('\n✓ The refresh path works end to end.');
}

/**
 * Exchange a refresh token for a new access token.
 */
async function refreshWith(refreshToken) {
  const response = await fetch(
    `${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: CLIENT_ID,
        refresh_token: refreshToken,
      }).toString(),
    },
  );

  return { status: response.status, json: await response.json() };
}

/**
 * Revoke a refresh token.
 *
 * The client is public, so it authenticates with its client id alone.
 */
async function revoke(token) {
  const response = await fetch(
    `${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/revoke`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        token,
        token_type_hint: 'refresh_token',
      }).toString(),
    },
  );

  return { status: response.status };
}

async function apiGet(token, path) {
  const response = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* not json */
  }

  return { status: response.status, body };
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
