/* eslint-disable no-console */
/**
 * Verify the SPA's authorization-code + PKCE flow against Keycloak.
 *
 * This is the flow the browser performs, scripted end to end:
 *
 *   1. GET  the authorize endpoint with a PKCE challenge
 *   2. POST the credentials to Keycloak's login form
 *   3. Read the authorization code from the redirect
 *   4. POST the code + verifier to the token endpoint
 *
 * It exists because the browser flow is the one part of the sign-in path
 * that cannot be exercised through the API alone.
 *
 *   node apps/api/scripts/verify-pkce.js
 */
const path = require('path');
const { createHash, randomBytes } = require('node:crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-pkce.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.VITE_KEYCLOAK_CLIENT_ID || 'iqz-kb-web';
const APP_URL = process.env.APP_PUBLIC_URL || 'http://localhost:5173';

const USERNAME = process.env.VERIFY_USER || 'dev@iqz.test';
const PASSWORD = process.env.VERIFY_PASSWORD || 'dev123';

/** A cookie jar that ignores the `Secure` attribute, which curl would. */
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

  console.log(`Realm:   ${REALM}`);
  console.log(`Client:  ${CLIENT_ID}`);
  console.log(`Redirect:${APP_URL}/login`);
  console.log(`Verifier:${verifier.length} chars, challenge ${challenge.length} chars\n`);

  // ---- 1. The authorize endpoint ---------------------------------------
  const page = await fetch(authorize, { redirect: 'manual' });
  rememberCookies(page);

  if (page.status !== 200) {
    throw new Error(
      `Authorize returned ${page.status}. The realm "${REALM}" or client "${CLIENT_ID}" may not exist.`,
    );
  }

  const html = await page.text();
  const actionMatch = html.match(/<form[^>]*action="([^"]+)"/);

  if (!actionMatch) {
    throw new Error('No login form on the Keycloak page: the client may be misconfigured.');
  }

  const action = actionMatch[1].replace(/&amp;/g, '&');
  console.log('✓ authorize returned the login form');

  // ---- 2. Post the credentials -----------------------------------------
  const login = await fetch(action, {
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

  const location = login.headers.get('location') ?? '';
  const code = new URL(location, APP_URL).searchParams.get('code');

  if (!code) {
    const body = await login.text();
    const reason = /id="input-error[^"]*"[^>]*>([^<]+)/.exec(body)?.[1] ?? '';
    throw new Error(
      `No authorization code in the redirect (${login.status}). ` +
        `Check the credentials. ${reason.trim()}`,
    );
  }

  // The code is a live credential. Its length is enough to show that one
  // came back, and a prefix of it is a prefix of a credential.
  console.log(`✓ signed in: authorization code received (${code.length} characters)`);
  console.log(`  redirected to: ${location.split('?')[0]}`);

  const returnedState = new URL(location, APP_URL).searchParams.get('state');
  if (returnedState !== state) {
    throw new Error('State mismatch: CSRF protection would reject this.');
  }
  console.log('✓ state round-tripped');

  // ---- 3. The token exchange -------------------------------------------
  const token = await fetch(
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

  const json = await token.json();

  if (!json.access_token) {
    throw new Error(`Token exchange failed: ${json.error} ${json.error_description}`);
  }

  console.log('✓ token acquired');

  const claims = JSON.parse(
    Buffer.from(json.access_token.split('.')[1], 'base64url').toString(),
  );

  /**
   * The claims are summarised rather than printed.
   *
   * The email is personal data and the roles and groups are the realm's
   * authorisation model. The counts show that the claims arrived, which
   * is what this check is for.
   */
  const roles = claims.resource_access?.['iqz-kb-web']?.roles ?? claims.realm_access?.roles ?? [];
  const groups = claims.groups ?? [];

  console.log('  aud:   ', JSON.stringify(claims.aud));
  console.log('  roles: ', `${roles.length} role(s)`);
  console.log('  groups:', `${groups.length} group(s)`);
  console.log('  email: ', claims.email ? 'present' : 'absent');

  if (!Array.isArray(claims.aud) || !claims.aud.includes(CLIENT_ID)) {
    throw new Error(
      `The audience "${JSON.stringify(claims.aud)}" does not include "${CLIENT_ID}". ` +
        'The API will reject every token.',
    );
  }

  console.log('\n✓ The browser sign-in path works end to end.');
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
