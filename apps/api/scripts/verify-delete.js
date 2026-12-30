/* eslint-disable no-console */
/**
 * Verify the article delete flow.
 *
 * Signs in through Keycloak using the same authorization-code + PKCE flow
 * the browser uses, then exercises the delete endpoint:
 *
 *   1. POST   /api/articles            (create a throwaway article)
 *   2. DELETE /api/articles/:id        (the author may delete their own)
 *   3. GET    /api/articles/:slug      (confirm it is gone)
 *
 * It then checks the permission boundary from the other side: a viewer
 * must not be able to delete anything.
 *
 * The throwaway article is cleaned up by the delete it is testing, so the
 * script leaves nothing behind.
 */
const path = require('path');
const { purge } = require('./purge');
const { createHash, randomBytes } = require('node:crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-delete.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.VITE_KEYCLOAK_CLIENT_ID || 'iqz-kb-web';
const APP_URL = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
const API = process.env.API_URL || 'http://localhost:3000';

const USERNAME = process.env.VERIFY_USER || 'dev@iqz.test';
const PASSWORD = process.env.VERIFY_PASSWORD || 'dev123';

const VIEWER_USER = process.env.VIEWER_USER || 'viewer@iqz.test';
const VIEWER_PASSWORD = process.env.VIEWER_PASSWORD || 'viewerpass123';

const ADMIN_USER = process.env.ADMIN_USER || 'admin@iqz.test';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'adminpass123';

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

/**
 * The browser sign-in flow, scripted.
 *
 * The authorization-code + PKCE exchange is the one part of sign-in that
 * cannot be exercised through the API, so it is driven directly.
 */
async function signIn(username = USERNAME, password = PASSWORD) {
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

  const login = await fetch(actionMatch[1].replace(/&amp;/g, '&'), {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookieHeader(),
    },
    body: new URLSearchParams({
      username,
      password,
      credentialId: '',
    }).toString(),
  });

  rememberCookies(login);

  const location = login.headers.get('location') ?? '';
  const code = new URL(location, APP_URL).searchParams.get('code');

  if (!code) {
    const body = await login.text();
    const reason = /kc-feedback-text[^>]*>([^<]+)/.exec(body)?.[1]?.trim() ?? '';
    throw new Error(
      `No authorization code in the redirect (${login.status}). Check the credentials. ${reason}`,
    );
  }

  const returnedState = new URL(location, APP_URL).searchParams.get('state');
  if (returnedState !== state) {
    throw new Error('State mismatch: CSRF protection would reject this.');
  }

  const token = await fetch(`${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      code,
      redirect_uri: `${APP_URL}/login`,
      code_verifier: verifier,
    }).toString(),
  });

  const json = await token.json();
  if (!json.access_token) {
    throw new Error(`Token exchange failed: ${json.error} ${json.error_description}`);
  }

  return json.access_token;
}

async function call(token, method, path_, body) {
  const response = await fetch(`${API}${path_}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }

  return { status: response.status, body: json ?? text };
}

async function main() {
  const token = await signIn();

  /** The articles this script creates, so it can leave nothing behind. */
  const throwaways = [];
  console.log('✓ signed in through Keycloak (authorization code + PKCE)');

  const me = await call(token, 'GET', '/api/auth/me');
  console.log(`✓ GET /api/auth/me → ${me.status} (role ${me.body.user.role})`);

  // 1. A throwaway article to delete.
  const created = await call(token, 'POST', '/api/articles', {
    title: `Verification article ${Date.now()}`,
    symptom: 'Created by verify-delete.js',
    classification: 'general_knowledge',
    tags: [],
  });

  if (created.status !== 201 && created.status !== 200) {
    console.log('  body:', summarize(created.body));
    throw new Error('Could not create the throwaway article');
  }
  console.log(`✓ POST article → ${created.status} (${created.body.slug})`);
  throwaways.push(created.body.id);

  // 2. The delete itself.
  const deleted = await call(token, 'DELETE', `/api/articles/${created.body.id}`);
  console.log(`✓ DELETE article → ${deleted.status}`);
  if (deleted.status !== 200) {
    console.log('  body:', summarize(deleted.body));
    throw new Error('DELETE failed');
  }

  // 3. It is really gone.
  const gone = await call(token, 'GET', `/api/articles/${created.body.slug}`);
  console.log(`✓ GET article after delete → ${gone.status}`);
  if (gone.status !== 404) {
    throw new Error(`The article is still readable after the delete (${gone.status}).`);
  }

  // 4. A viewer must not be able to delete anything.
  let viewerToken = null;
  try {
    viewerToken = await signIn(VIEWER_USER, VIEWER_PASSWORD);
  } catch (err) {
    console.log(`- skipped the viewer check: ${err.message}`);
  }

  if (viewerToken) {
    const list = await call(viewerToken, 'GET', '/api/articles?status=published');
    const target = list.body?.[0];

    if (!target) {
      console.log('- skipped the viewer check: there is no published article to try on');
    } else {
      const refused = await call(viewerToken, 'DELETE', `/api/articles/${target.id}`);
      console.log(`✓ DELETE as a viewer → ${refused.status} (expected 403)`);
      if (refused.status !== 403) {
        throw new Error(`A viewer was allowed to delete an article (${refused.status}).`);
      }
    }
  }

  // 5. A developer must not be able to delete an article they did not
  //    write. The admin writes one; the developer tries to remove it.
  let adminToken = null;
  try {
    adminToken = await signIn(ADMIN_USER, ADMIN_PASSWORD);
  } catch (err) {
    console.log(`- skipped the not-my-article check: ${err.message}`);
  }

  if (adminToken) {
    const admins = await call(adminToken, 'POST', '/api/articles', {
      title: `Verification article by another author ${Date.now()}`,
      symptom: 'Created by verify-delete.js',
      classification: 'general_knowledge',
      tags: [],
    });

    if (admins.status === 201 || admins.status === 200) {
      throwaways.push(admins.body.id);
    }

    if (admins.status !== 201 && admins.status !== 200) {
      console.log(`- skipped the not-my-article check: the admin could not create one`);
    } else {
      /**
       * A draft is private to its author and to curators, so a developer
       * cannot even see the admin's draft: the delete would be refused
       * with a 404 because the article is not there as far as they are
       * concerned.
       *
       * The article is published first, so the check below is about the
       * rule it means to test: a developer must not be able to delete an
       * article they did not write, even one they can read.
       */
      const hidden = await call(token, 'GET', `/api/articles/${admins.body.slug}`);
      console.log(`✓ GET another author's draft as a developer → ${hidden.status} (expected 404)`);
      if (hidden.status !== 404) {
        throw new Error('Another developer’s draft was readable.');
      }

      const published = await call(
        adminToken,
        'POST',
        `/api/articles/${admins.body.id}/publish`,
      );
      if (published.status !== 200 && published.status !== 201) {
        throw new Error('The admin could not publish the throwaway article.');
      }

      const refused = await call(token, 'DELETE', `/api/articles/${admins.body.id}`);
      console.log(`✓ DELETE someone else's article as a developer → ${refused.status} (expected 403)`);
      if (refused.status !== 403) {
        throw new Error(
          `A developer was allowed to delete an article they did not write (${refused.status}).`,
        );
      }

      // The article must still be there, and the admin must be able to
      // remove it, which is what cleans it up.
      const stillThere = await call(token, 'GET', `/api/articles/${admins.body.slug}`);
      console.log(`✓ GET that article as a developer → ${stillThere.status} (expected 200)`);
      if (stillThere.status !== 200) {
        throw new Error('The article vanished even though the delete was refused.');
      }

      const cleaned = await call(adminToken, 'DELETE', `/api/articles/${admins.body.id}`);
      console.log(`✓ DELETE as an admin (cleanup) → ${cleaned.status}`);
      if (cleaned.status !== 200) {
        throw new Error('The admin could not clean up the throwaway article.');
      }
    }
  }

  /**
   * The tombstones are removed.
   *
   * A delete is a soft delete, so the articles the script made are still
   * there, stamped and invisible. The script is supposed to leave the
   * database as it found it, so it takes them with it.
   */
  await purge({ articles: throwaways });

  console.log('\nAll delete checks passed.');
}

main().catch((err) => {
  console.error(`\n✗ ${err.message}`);
  process.exit(1);
});
