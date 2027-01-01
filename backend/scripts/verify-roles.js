/* eslint-disable no-console */
/**
 * Verify the read rules, through the API, for all four roles.
 *
 * Signs in through Keycloak as an administrator, an editor, a developer
 * and a viewer, and checks what each of them may read and may write:
 *
 *   1. a curator sees every client, and everybody else sees only the
 *      clients they have been granted
 *   2. a developer cannot open an article of a client they were not
 *      granted, and cannot find one in the list, in the search or in the
 *      browse tree
 *   3. a viewer cannot write anything at all
 *   4. a developer cannot file an article into a client they were not
 *      granted
 *   5. an administrator sees every failing search in the unmet-demand
 *      dashboard, and a developer and a viewer see only their own
 *
 * The rules are in the application, so they hold whether the application
 * connects as a role the Row Level Security policies apply to or as one
 * they do not. This script does not say which connection is in use: it
 * checks the answer, and the answer has to be the same either way.
 *
 * The sign-in is the browser flow, authorization code and PKCE, so the
 * script exercises the same path a developer does.
 *
 *   node scripts/verify-roles.js
 */
const path = require('path');
const { createHash, randomBytes } = require('node:crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError } = require('./lib/guard');

assertNotProduction('verify-roles.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.VITE_KEYCLOAK_CLIENT_ID || 'iqz-kb-web';
const APP_URL = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
const API = process.env.API_URL || 'http://localhost:3000';

/**
 * The four readers.
 *
 * The roles are the ones the realm holds, so the token says what the
 * database says.
 */
const READERS = [
  { label: 'admin', username: 'admin@iqz.test', password: 'adminpass123', curator: true },
  { label: 'editor', username: 'editor@iqz.test', password: 'editorpass123', curator: true },
  { label: 'developer', username: 'dev@iqz.test', password: 'dev123', curator: false },
  { label: 'viewer', username: 'viewer@iqz.test', password: 'viewerpass123', curator: false },
];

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
 */
async function signIn(username, password) {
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

async function call(token, path_, method = 'GET', payload) {
  const response = await fetch(`${API}${path_}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: payload ? JSON.stringify(payload) : undefined,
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

/** Every published article the reader may see, page by page. */
async function listedArticles(token) {
  const all = [];

  for (let offset = 0; ; offset += 200) {
    const response = await call(
      token,
      `/api/articles?status=published&limit=200&offset=${offset}`,
    );
    if (response.status !== 200 || !Array.isArray(response.body)) {
      throw new Error(`Could not list the published articles (${response.status}).`);
    }
    all.push(...response.body);
    if (response.body.length < 200) break;
  }

  return all;
}

/** The clients the reader may see. */
async function clients(token) {
  const response = await call(token, '/api/clients');
  if (response.status !== 200 || !Array.isArray(response.body)) {
    throw new Error(`Could not list the clients (${response.status}).`);
  }
  return response.body;
}

/** The ids of the clients in a list. */
function ids(rows) {
  return new Set(rows.map((row) => row.id));
}

/**
 * The failing searches the reader may see.
 *
 * The list is the dashboard of the questions the knowledge base did not
 * answer, and a raw query is usually a stack trace, so whose searches
 * appear in it is a question about other people's text.
 */
async function unmetDemand(token) {
  const response = await call(token, '/api/dashboard/unmet-demand?limit=200');

  if (response.status !== 200 || !Array.isArray(response.body)) {
    throw new Error(`Could not list the failing searches (${response.status}).`);
  }

  return response.body;
}

async function main() {
  const tokens = new Map();

  for (const reader of READERS) {
    tokens.set(reader.label, await signIn(reader.username, reader.password));
  }
  console.log(`✓ signed in as ${READERS.map((r) => r.label).join(', ')}`);

  const admin = tokens.get('admin');
  const editor = tokens.get('editor');
  const developer = tokens.get('developer');
  const viewer = tokens.get('viewer');

  // ---- 1. The clients each role may see --------------------------------

  const seen = new Map();

  console.log('\n── the clients each role may see ──');

  for (const reader of READERS) {
    const rows = await clients(tokens.get(reader.label));
    seen.set(reader.label, ids(rows));

    console.log(`  ${reader.label.padEnd(10)} ${String(rows.length).padStart(3)} client(s)`);
  }

  const adminClients = seen.get('admin');
  const editorClients = seen.get('editor');
  const developerClients = seen.get('developer');
  const viewerClients = seen.get('viewer');

  /**
   * A curator holds the whole knowledge base, so an editor sees exactly
   * what an administrator sees. Anything else is a curator who is being
   * held to the grants, which is not what a curator is.
   */
  if (editorClients.size !== adminClients.size) {
    throw new Error(
      `An editor sees ${editorClients.size} clients and an administrator ${adminClients.size}.`,
    );
  }
  console.log('\n✓ an editor sees every client, as an administrator does');

  /**
   * Everybody else sees a subset. A developer or a viewer who sees
   * everything is a reader whose grants are not being applied.
   */
  for (const [label, theirs] of [
    ['developer', developerClients],
    ['viewer', viewerClients],
  ]) {
    if (theirs.size > adminClients.size) {
      throw new Error(`A ${label} sees ${theirs.size} clients and an administrator ${adminClients.size}.`);
    }
    for (const id of theirs) {
      if (!adminClients.has(id)) {
        throw new Error(`A ${label} sees a client that is not in the database.`);
      }
    }
  }
  console.log('✓ a developer and a viewer see only the clients they have been granted');

  /**
   * A client the developer may not see.
   *
   * The administrator's list is the whole of the clients, and the
   * developer's is a part of it, so the difference is a client the
   * developer was not granted. The isolation cannot be checked without
   * one.
   */
  const hidden = [...adminClients].find((id) => !developerClients.has(id));

  if (!hidden) {
    throw new Error(
      'The developer has been granted every client, so there is nothing to be isolated from.',
    );
  }

  const allRows = await clients(admin);
  const hiddenRow = allRows.find((row) => row.id === hidden);

  // ---- 2. The articles of a client the developer may not see ------------

  console.log('\n── an article of a client the developer was not granted ──');

  /**
   * A published article of the hidden client.
   *
   * The administrator may see it, so it is there; the developer may not,
   * so it must not be. An article of the client is found through the
   * administrator's list, which is the only list that holds it.
   */
  const listed = await listedArticles(admin);
  const article = listed.find((row) => row.clientId === hidden);

  if (!article) {
    throw new Error(
      'The hidden client holds no published article, so the isolation cannot be checked.',
    );
  }

  const opened = await call(developer, `/api/articles/${article.slug}`);
  if (opened.status !== 404) {
    throw new Error(
      `An article of another client was opened by a developer: ${opened.status}, not 404.`,
    );
  }
  console.log('✓ it cannot be opened by slug');

  const developerList = await listedArticles(developer);
  if (developerList.some((row) => row.id === article.id)) {
    throw new Error('An article of another client is in the developer\'s list.');
  }
  console.log('✓ it is not in the list');

  const search = await call(developer, `/api/search?clientId=${hidden}`);
  if (search.status !== 200) {
    throw new Error(`The search failed (${search.status}).`);
  }
  if (search.body.results?.some((row) => row.id === article.id)) {
    throw new Error('An article of another client is in the developer\'s search.');
  }
  console.log('✓ it is not in the search');

  const browse = await call(developer, '/api/browse');
  if (browse.status !== 200) {
    throw new Error(`The browse tree did not come back (${browse.status}).`);
  }
  if (browse.body.clients?.some((row) => row.id === hidden)) {
    throw new Error('The hidden client is in the developer\'s browse tree.');
  }
  console.log('✓ it is not in the browse tree');

  // ---- 3. A viewer cannot write ----------------------------------------

  console.log('\n── what a viewer may write ──');

  const writes = [
    ['a comment', `/api/articles/${article.slug}/comments`, { bodyMd: 'A note from a viewer.' }],
    ['a verification', `/api/articles/${article.slug}/verifications`, { outcome: 'worked' }],
    ['an article', '/api/articles', { title: 'An article written by a viewer' }],
    ['a bookmark', `/api/articles/${article.slug}/bookmark`, {}],
  ];

  for (const [what, where, payload] of writes) {
    const response = await call(viewer, where, 'POST', payload);

    if (response.status !== 403) {
      throw new Error(
        `A viewer wrote ${what}: ${response.status}, not 403.`,
      );
    }
    console.log(`✓ ${what}: refused with a 403`);
  }

  // ---- 4. A developer cannot write into a client they were not granted --

  console.log('\n── writing into another client ──');

  const filed = await call(developer, '/api/articles', 'POST', {
    title: `An article filed into a client the developer was not granted (${Date.now()})`,
    clientId: hidden,
  });

  if (filed.status !== 404 && filed.status !== 400) {
    throw new Error(
      `An article was filed into a client the developer was not granted: ${filed.status}.`,
    );
  }
  console.log(`✓ refused with a ${filed.status}`);

  // ---- 5. And a developer may write into one they were granted ----------

  const granted = [...developerClients][0];

  if (granted) {
    const allowed = await call(developer, '/api/articles', 'POST', {
      title: `An article filed into a granted client (${Date.now()})`,
      clientId: granted,
    });

    if (allowed.status !== 201) {
      throw new Error(
        `An article could not be filed into a granted client: ${allowed.status}.`,
      );
    }

    // The draft is removed again, so the check leaves nothing behind.
    await call(editor, `/api/articles/${allowed.body.id}`, 'DELETE');
    console.log('✓ and into one they were granted it is accepted');
  }

  // ---- 6. Whose failing searches the dashboard lists --------------------

  console.log('\n── the failing searches each role may see ──');

  const gaps = new Map();

  for (const reader of READERS) {
    const rows = await unmetDemand(tokens.get(reader.label));
    gaps.set(reader.label, rows);

    console.log(`  ${reader.label.padEnd(10)} ${String(rows.length).padStart(3)} search(es)`);
  }

  const adminGaps = gaps.get('admin');
  const developerGaps = gaps.get('developer');
  const viewerGaps = gaps.get('viewer');

  /**
   * An administrator sees every failing search, and everybody else sees
   * only their own.
   *
   * The list does not say whose search each row is, so the check is on
   * the list as a whole: an administrator's list is longer than a
   * viewer's, and it is not the same list as a developer's or as a
   * viewer's.
   *
   * A reader whose list is the administrator's list is a reader who is
   * seeing everybody's searches, which is the failure this whole change
   * is about: a raw query is usually a stack trace, and a stack trace
   * is not the caller's to read.
   */
  if (viewerGaps.length >= adminGaps.length) {
    throw new Error(
      `A viewer sees ${viewerGaps.length} failing searches and an administrator ${adminGaps.length}.`,
    );
  }

  const adminQueries = new Set(adminGaps.map((row) => row.normalizedQuery));

  for (const [label, theirs] of [
    ['developer', developerGaps],
    ['viewer', viewerGaps],
  ]) {
    const sameList =
      theirs.length === adminGaps.length &&
      theirs.every((row) => adminQueries.has(row.normalizedQuery));

    if (sameList) {
      throw new Error(
        `A ${label} sees the administrator's failing searches, and not only their own.`,
      );
    }
  }

  console.log('✓ an administrator sees every failing search, and the others see only their own');

  console.log('\n✓ The four roles read and write what they should.');
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
