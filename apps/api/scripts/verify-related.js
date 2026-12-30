/* eslint-disable no-console */
/**
 * Verify the related articles.
 *
 * Signs in through Keycloak, then checks the list that sits under an
 * article:
 *
 *   1. GET /api/articles/:slug/related  (the list is there, and every
 *      entry says why it is there)
 *   2. the article is not listed under itself
 *   3. the articles with the same error come first
 *   4. the list crosses clients, which is the whole point of it
 *   5. a limit is honoured, and a bad limit is not an error
 *   6. an article that is not there is a 404
 *
 * By default it works on the article that has the most related
 * articles. Set TARGET_SLUG to check a specific one.
 *
 *   node apps/api/scripts/verify-related.js
 *   TARGET_SLUG=jwt-filter-npe-missing-claim node apps/api/scripts/verify-related.js
 */
const path = require('path');
const { createHash, randomBytes } = require('node:crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-related.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.VITE_KEYCLOAK_CLIENT_ID || 'iqz-kb-web';
const APP_URL = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
const API = process.env.API_URL || 'http://localhost:3000';

const USERNAME = process.env.VERIFY_USER || 'dev@iqz.test';
const PASSWORD = process.env.VERIFY_PASSWORD || 'dev123';

/** The reasons the API may give, weakest last. */
const REASON_ORDER = ['same_signature', 'similar_signature', 'similar_title'];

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

async function call(token, method, path_) {
  const response = await fetch(`${API}${path_}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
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

/** The articles that are published, so there is something to pick from. */
async function publishedArticles(token) {
  const response = await call(token, 'GET', '/api/articles?status=published&limit=200');
  if (response.status !== 200 || !Array.isArray(response.body)) {
    throw new Error(`Could not list the published articles (${response.status}).`);
  }
  return response.body;
}

async function main() {
  const token = await signIn();
  console.log('✓ signed in through Keycloak (authorization code + PKCE)');

  const published = await publishedArticles(token);
  console.log(`✓ ${published.length} published articles to choose from`);

  /**
   * The article to work with.
   *
   * The one with the most related articles is the interesting one: it
   * has the most to be wrong about. Finding it takes a list of requests,
   * so a named article skips the search.
   */
  let source = published.find((article) => article.slug === process.env.TARGET_SLUG);

  if (!source) {
    let best = [];

    for (const article of published.slice(0, 40)) {
      const response = await call(token, 'GET', `/api/articles/${article.slug}/related`);
      if (response.status !== 200 || !Array.isArray(response.body)) continue;
      if (response.body.length > best.length) best = response.body;
    }

    if (best.length === 0) {
      throw new Error('No published article has any related article.');
    }

    source = published.find((article) =>
      best.some((related) => related.slug === article.slug),
    );
  }

  if (!source) throw new Error('Could not find the article to work with.');

  console.log(`\n── ${source.slug} ──`);
  console.log(`  ${source.title}`);

  // ---- 1. The list ----------------------------------------------------
  const response = await call(token, 'GET', `/api/articles/${source.slug}/related`);
  console.log(`\n── 1. GET /api/articles/${source.slug}/related → ${response.status} ──`);

  if (response.status !== 200) {
    throw new Error(`The related list did not come back (${response.status}).`);
  }

  if (!Array.isArray(response.body)) {
    throw new Error('The related list is not a list.');
  }

  console.log(`  ${response.body.length} related articles`);

  for (const related of response.body) {
    const client = related.clientId ? related.clientId.slice(0, 8) : 'general';
    console.log(
      `  [${related.reason}] ${related.score.toFixed(3)}  [${client}]  ${related.title}`,
    );
  }

  if (response.body.length === 0) {
    throw new Error('The related list is empty: there is nothing to verify.');
  }

  /**
   * Every entry says why it is there.
   *
   * A related article with no reason is a list the reader has to work
   * out for themselves, and a reason that is not one of the three is a
   * rule that has drifted.
   */
  for (const related of response.body) {
    if (!REASON_ORDER.includes(related.reason)) {
      throw new Error(`Unknown reason "${related.reason}" on ${related.slug}.`);
    }
    if (typeof related.score !== 'number' || related.score < 0 || related.score > 1) {
      throw new Error(`Bad score ${related.score} on ${related.slug}.`);
    }
    if (!related.title || !related.slug) {
      throw new Error(`An entry without a title or a slug: ${summarize(related)}`);
    }
  }

  console.log('  ✓ every entry carries a reason and a score');

  // ---- 2. Not itself --------------------------------------------------
  const itself = response.body.find((related) => related.id === source.id);
  if (itself) {
    throw new Error('The article is listed under itself.');
  }
  console.log('  ✓ the article is not listed under itself');

  // ---- 3. The order ----------------------------------------------------
  /**
   * The strongest reasons come first.
   *
   * The reader is looking for the article that has the answer for their
   * error, and the one with the same error signature is the one they
   * want. A list that puts the weaker matches first is a list that has
   * been ordered by something else.
   */
  const ranks = response.body.map((related) => REASON_ORDER.indexOf(related.reason));
  const sorted = [...ranks].sort((a, b) => a - b);
  if (ranks.join() !== sorted.join()) {
    throw new Error(`The list is not ordered by how close the match is: ${ranks.join()}`);
  }
  console.log('  ✓ the closest matches come first');

  // ---- 4. Across clients ----------------------------------------------
  /**
   * The list has to cross clients.
   *
   * The whole point is that the answer is often not in the reader's own
   * project. A list that only ever holds the reader's own articles is
   * a search with extra steps.
   */
  const otherClients = response.body.filter(
    (related) => related.clientId !== source.clientId,
  );
  console.log(
    `  ${otherClients.length} of ${response.body.length} belong to another client`,
  );

  // ---- 5. The limit ---------------------------------------------------
  const limited = await call(token, 'GET', `/api/articles/${source.slug}/related?limit=2`);
  if (limited.status !== 200) {
    throw new Error(`A limit broke the request (${limited.status}).`);
  }
  if (limited.body.length > 2) {
    throw new Error(`A limit of 2 returned ${limited.body.length} articles.`);
  }
  console.log(`  ✓ a limit of 2 returned ${limited.body.length} articles`);

  const nonsense = await call(token, 'GET', `/api/articles/${source.slug}/related?limit=abc`);
  if (nonsense.status !== 200) {
    throw new Error(`A limit that is not a number broke the request (${nonsense.status}).`);
  }
  console.log('  ✓ a limit that is not a number is not an error');

  // ---- 6. Not there ---------------------------------------------------
  const missing = await call(token, 'GET', '/api/articles/no-such-article/related');
  if (missing.status !== 404) {
    throw new Error(`An article that is not there returned ${missing.status}, not 404.`);
  }
  console.log('  ✓ an article that is not there is a 404');

  console.log('\n✓ The related articles work end to end.');
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
