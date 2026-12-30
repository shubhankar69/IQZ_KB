/* eslint-disable no-console */
/**
 * Verify the view counter.
 *
 * A view is a reader arriving. It used to be counted by reading the
 * article, which meant the counter went up on every GET, and the article
 * is fetched again whenever something about it changes, so pressing
 * "Worked" made the number on the sidebar go up by one.
 *
 * The check is against the live API and the database, because the rule is
 * about what the two of them do together:
 *
 *   1. POST  /api/articles/:id/view       (a draft does not collect it)
 *   2. POST  /api/articles/:id/publish    (it is in circulation now)
 *   3. GET   /api/articles/:slug          (the count does not move)
 *   4. POST  /api/articles/:id/verifications   (the count does not move)
 *   5. GET   /api/articles/:slug          (the count does not move)
 *   6. POST  /api/articles/:id/view       (the count moves by one, in the
 *                                          background)
 *   7. POST  /api/articles/:id/view       (the count does not move: once
 *                                          an hour per reader)
 *
 * The article is published before the counter is checked, because a
 * draft does not collect views: a view is a reader arriving, and a reader
 * does not arrive at a draft, which is not in the search index and cannot
 * be found. Counting the openings of a draft would hand the article a
 * popularity it had not earned, and that popularity is carried over to
 * the published article. The first check is that rule, made explicit.
 *
 * The article it uses is one it creates, so the run leaves nothing behind
 * and does not disturb the counts of anything that was already there.
 *
 *   node apps/api/scripts/verify-views.js
 */
const path = require('path');
const { createHash, randomBytes } = require('node:crypto');
const { Client } = require('pg');
const { purge } = require('./purge');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-views.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.VITE_KEYCLOAK_CLIENT_ID || 'iqz-kb-web';
const APP_URL = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
const API = process.env.API_URL || 'http://localhost:3000';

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

/** The browser sign-in flow, scripted. */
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
    const reason = /kc-feedback-text[^>]*>([^<]+)/.exec(body)?.[1]?.trim() ?? '';
    throw new Error(
      `No authorization code in the redirect (${login.status}). Check the credentials. ${reason}`,
    );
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

/** The count as the database has it, which is the number that matters. */
async function storedCount(db, articleId) {
  const result = await db.query('SELECT view_count FROM articles WHERE id = $1', [articleId]);
  return result.rows[0].view_count;
}

/**
 * How many views are on the record for an article.
 *
 * The count on the article row is what the reader sees, and the rows are
 * what was actually written. Both are checked, because a number that says
 * one thing and a record that says another is a bug in one of them.
 */
async function storedViewRows(db, articleId) {
  const result = await db.query(
    'SELECT count(*)::int AS n FROM article_views WHERE article_id = $1',
    [articleId],
  );
  return result.rows[0].n;
}

/**
 * Wait for the count to reach a number.
 *
 * The counting happens in the background (the API answers "noted" and
 * writes the view afterwards), so the number turns up a moment later.
 */
async function waitForCount(db, articleId, expected, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const count = await storedCount(db, articleId);
    if (count === expected) return count;
    if (Date.now() > deadline) return count;

    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

let failures = 0;

function check(label, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `: expected ${expected}, got ${actual}`}`);
}

async function main() {
  const token = await signIn();
  console.log('✓ signed in through Keycloak (authorization code + PKCE)');

  /**
   * The database, read as the owner.
   *
   * The application role would not do: it applies Row Level Security, and
   * a connection with nobody's identity in it sees no rows at all. The
   * script is checking what the database holds, so it reads it as the
   * owner does.
   */
  const db = new Client({
    connectionString: process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL,
  });
  await db.connect();

  /**
   * An article of its own.
   *
   * The run has to leave the counts of the seeded articles alone, so it
   * writes one, checks it, and removes it.
   */
  const title = `View counter check ${randomBytes(4).toString('hex')}`;
  const created = await call(token, 'POST', '/api/articles', {
    title,
    symptom: 'A view is a reader arriving',
    rootCause: 'The counter was counting fetches',
    solutionMd: 'Record the view instead of inferring it.',
  });

  if (created.status !== 200 && created.status !== 201) {
    throw new Error(`Could not create the article to check (${created.status}).`);
  }

  const article = created.body;
  const id = article.id;

  try {
    /**
     * A draft does not collect views.
     *
     * A view is a reader arriving, and a reader does not arrive at a
     * draft: a draft is not in the search index and cannot be found, so
     * the only people who open one are its author and the people
     * curating it. Those openings are not readers, and counting them
     * would hand the article a popularity it had not earned, which is
     * then carried over to the published article.
     *
     * The check comes before the publish, because that is the only moment
     * the article is a draft. After this the counter is checked against a
     * published article, which is where a reader can arrive at all.
     */
    const draftView = await call(token, 'POST', `/api/articles/${id}/view`);
    check('a draft is noted too', draftView.body.ok, true);
    check('but a draft does not collect a view', await storedCount(db, id), 0);
    check('and no view row is on the record for it', await storedViewRows(db, id), 0);

    /**
     * Into circulation.
     *
     * The counter is checked from here on, because this is the state a
     * reader can arrive at. A draft would answer every check the same
     * way, and would say nothing about whether the counter works.
     */
    const published = await call(token, 'POST', `/api/articles/${id}/publish`);
    check('the article is published', published.body.status, 'published');

    const before = await storedCount(db, id);

    const read = await call(token, 'GET', `/api/articles/${article.slug}`);
    check('reading the article does not count a view', await storedCount(db, id), before);
    check('the article says so too', read.body.viewCount, before);

    await call(token, 'POST', `/api/articles/${id}/verifications`, { outcome: 'worked' });
    check('verifying does not count a view', await storedCount(db, id), before);

    const readAgain = await call(token, 'GET', `/api/articles/${article.slug}`);
    check('reading it again does not count a view', await storedCount(db, id), before);
    check('the number on the page does not move', readAgain.body.viewCount, before);

    const started = Date.now();
    const view = await call(token, 'POST', `/api/articles/${id}/view`);
    const elapsed = Date.now() - started;
    check('the answer is "noted"', view.body.ok, true);
    console.log(`  · the request came back in ${elapsed}ms: the counting is not in it`);

    /**
     * The counting happens after the answer.
     *
     * The reader is not made to wait for a counter, and the number that
     * lands a moment later is invisible to them.
     */
    check('the view is counted in the background', await waitForCount(db, id, before + 1), before + 1);

    await call(token, 'POST', `/api/articles/${id}/view`);
    check('opening it again in the same hour does not', await storedCount(db, id), before + 1);

    const after = await call(token, 'GET', `/api/articles/${article.slug}`);
    check('and the number on the page agrees', after.body.viewCount, before + 1);

    check('one view row is on the record', await storedViewRows(db, id), 1);
  } finally {
    await call(token, 'DELETE', `/api/articles/${id}`);
    await purge({ articles: [id] });
    await db.end();
  }

  if (failures > 0) {
    throw new Error(`${failures} check(s) failed.`);
  }

  console.log('\nAll view counter checks passed.');
}

main().catch((error) => {
  console.error(`\n✗ ${error.message}`);
  process.exit(1);
});
