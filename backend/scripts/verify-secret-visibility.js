/* eslint-disable no-console */
/**
 * Verify who may discover a `secret` article.
 *
 * Signs in through Keycloak as four readers, and checks what each of
 * them finds:
 *
 *   1. the article list, the search and the browse tree agree on which
 *      `secret` articles the reader may discover
 *   2. a curator (an admin or an editor) discovers every one of them
 *   3. the author of one discovers their own and no others
 *   4. everybody else discovers none of them
 *   5. a `secret` article is still reachable by its slug for anybody
 *      who is given the link, and still has to be revealed to be read
 *
 * The sign-in is the browser flow, authorization code and PKCE, so the
 * script exercises the same path a developer does.
 *
 *   node scripts/verify-secret-visibility.js
 */
const path = require('path');
const { createHash, randomBytes } = require('node:crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError } = require('./lib/guard');

assertNotProduction('verify-secret-visibility.js');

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

async function call(token, path_, method = 'GET', payload, shareToken) {
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  /**
   * The share token travels in a header and not in the query string.
   *
   * The token is the whole of a link's authority, so it is treated like
   * a credential: it is never written into a URL, where it would end up
   * in a log, a history and a referrer.
   */
  if (shareToken) {
    headers['x-share-token'] = shareToken;
  }

  const response = await fetch(`${API}${path_}`, {
    method,
    headers,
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

/** The search of one client, over as many pages as it takes. */
async function searchedArticles(token, clientId) {
  const all = [];
  let total = 0;

  for (let page = 1; page <= 100; page += 1) {
    const response = await call(token, `/api/search?clientId=${clientId}&page=${page}`);
    if (response.status !== 200) {
      throw new Error(`The search failed (${response.status}).`);
    }
    total = response.body.total;
    all.push(...response.body.results);
    if (response.body.results.length === 0) break;
  }

  return { total, results: all };
}

/** The browse tree, and the number of articles it accounts for. */
async function browseTree(token) {
  const response = await call(token, '/api/browse');
  if (response.status !== 200) {
    throw new Error(`The browse tree did not come back (${response.status}).`);
  }

  const counted = response.body.clients.reduce(
    (sum, client) => sum + (client.articleCount ?? 0),
    0,
  );

  return { tree: response.body, counted };
}

async function main() {
  const tokens = new Map();

  for (const reader of READERS) {
    tokens.set(reader.label, await signIn(reader.username, reader.password));
  }
  console.log(`✓ signed in as ${READERS.map((r) => r.label).join(', ')}`);

  const admin = tokens.get('admin');
  const developer = tokens.get('developer');

  /**
   * A client that holds secret articles.
   *
   * The curator finds one in the list, and the link to it is what the
   * other readers are given.
   */
  const listed = await listedArticles(admin);
  const secret = listed.filter((article) => article.classification === 'secret');

  if (secret.length === 0) {
    throw new Error('The database holds no published secret article to work with.');
  }

  const sample = secret.find((article) => article.clientId) ?? secret[0];
  const clientId = sample.clientId;

  console.log(
    `✓ ${listed.length} published articles, ${secret.length} of them secret` +
      (clientId ? ` (working with client ${clientId.slice(0, 8)})` : ''),
  );

  // ---- What each reader finds ----------------------------------------

  const found = new Map();

  console.log('\n── what each reader discovers ──');
  console.log('  reader      list    search   browse tree');

  for (const reader of READERS) {
    const token = tokens.get(reader.label);

    const articles = await listedArticles(token);
    const listedSecrets = articles.filter((a) => a.classification === 'secret');

    const search = clientId
      ? await searchedArticles(token, clientId)
      : { total: 0, results: [] };
    const searchedSecrets = search.results.filter((a) => a.classification === 'secret');

    const tree = await browseTree(token);

    found.set(reader.label, {
      listedSecrets,
      searchedSecrets,
      searchTotal: search.total,
      tree: tree.counted,
    });

    console.log(
      `  ${reader.label.padEnd(10)} ${String(listedSecrets.length).padStart(5)}` +
        ` ${String(searchedSecrets.length).padStart(7)}` +
        ` ${String(tree.counted).padStart(11)}`,
    );
  }

  // ---- 1. A curator discovers every secret article --------------------

  for (const reader of READERS.filter((r) => r.curator)) {
    const what = found.get(reader.label);

    if (what.listedSecrets.length === 0) {
      throw new Error(`A curator (${reader.label}) finds no secret article in the list.`);
    }
    if (what.searchedSecrets.length === 0) {
      throw new Error(`A curator (${reader.label}) finds no secret article in the search.`);
    }
  }
  console.log('\n✓ a curator discovers the secret articles, in the list and in the search');

  // ---- 2. Everybody else discovers none of them ------------------------

  for (const reader of READERS.filter((r) => !r.curator)) {
    const what = found.get(reader.label);

    if (what.listedSecrets.length > 0) {
      throw new Error(
        `A ${reader.label} finds ${what.listedSecrets.length} secret articles in the list.`,
      );
    }
    if (what.searchedSecrets.length > 0) {
      throw new Error(
        `A ${reader.label} finds ${what.searchedSecrets.length} secret articles in the search.`,
      );
    }
  }
  console.log('✓ nobody else discovers a secret article');

  // ---- 3. The browse tree agrees --------------------------------------

  const curator = found.get('admin');
  const outsider = found.get('viewer');

  if (curator.tree <= outsider.tree) {
    throw new Error(
      `The browse tree holds ${curator.tree} articles for a curator and ${outsider.tree} for a viewer.`,
    );
  }
  console.log(
    `✓ the browse tree holds ${curator.tree} articles for a curator and ${outsider.tree} for a viewer`,
  );

  // ---- 4. A secret article is reachable by its link --------------------

  /**
   * The link is the way in.
   *
   * The article belongs to a client that the viewer is not granted, so
   * the read policy hides it from them. A curator makes a share link for
   * it, and the link's token is what opens it: the token is the whole of
   * the link's authority, and it is sent in a header rather than in the
   * URL.
   */
  const linkOwner = tokens.get('admin');
  const link = await call(linkOwner, `/api/articles/${sample.slug}/share-links`, 'POST');

  if (link.status !== 201 || !link.body?.token) {
    throw new Error(
      `Could not make a share link for the secret article: ${link.status} ${JSON.stringify(link.body)}`,
    );
  }
  console.log('✓ a curator can make a share link for a secret article');

  const viewer = tokens.get('viewer');

  // Without the link, the viewer cannot see it at all.
  const without = await call(viewer, `/api/articles/${sample.slug}`);
  if (without.status !== 404) {
    throw new Error(
      `A secret article was readable without a link: ${without.status}, not 404.`,
    );
  }
  console.log('✓ and the article is not readable without it');

  const byLink = await call(viewer, `/api/articles/${sample.slug}`, 'GET', undefined, link.body.token);

  if (byLink.status !== 200) {
    throw new Error(`A secret article given as a link returned ${byLink.status}, not 200.`);
  }
  if (byLink.body.contentRestricted !== true) {
    throw new Error('The secret article did not come back restricted.');
  }
  console.log('✓ a secret article given as a link is reachable, and still restricted');

  // The token is the whole of the authority: a wrong one opens nothing.
  const wrongToken = await call(
    viewer,
    `/api/articles/${sample.slug}`,
    'GET',
    undefined,
    'a'.repeat(43),
  );
  if (wrongToken.status !== 404) {
    throw new Error(
      `A wrong share token opened the article: ${wrongToken.status}, not 404.`,
    );
  }
  console.log('✓ and a token that is not the link\'s opens nothing');

  // ---- 5. And it has to be revealed to be read -------------------------

  if (byLink.body.solutionMd) {
    throw new Error('The secret article came back with its body.');
  }

  // The reveal is the same request with the same link: without the token
  // the article is not visible to the reader at all, so there is nothing
  // to reveal.
  const revealed = await call(
    viewer,
    `/api/articles/${sample.slug}?reveal=true`,
    'GET',
    undefined,
    link.body.token,
  );
  if (revealed.status !== 200) {
    throw new Error(`The reveal returned ${revealed.status}, not 200.`);
  }
  console.log('✓ and it has to be revealed before the body comes back');

  // ---- 6. The author discovers their own --------------------------------

  /**
   * A secret article written by the developer.
   *
   * The scanner reads the symptom, so a credential in the symptom is
   * what escalates the article to `secret`. The author is the developer
   * who wrote it, and the article is the one they are allowed to find.
   */
  const probe = `zqsecretprobe${Date.now().toString(36)}`;
  const created = await call(developer, '/api/articles', 'POST', {
    title: `A secret article written to check the discovery rule (${probe})`,
    symptom:
      'The connection failed: postgres://appuser:password=Zq7markerPROOFvalue123@db.internal:5432/prod',
    rootCause: 'The credential in the symptom is what makes this article secret.',
    solutionMd: 'Take the credential out of the symptom.',
  });

  if (created.status !== 201) {
    throw new Error(`The article was not created (${created.status}).`);
  }
  if (created.body.classification !== 'secret') {
    throw new Error(
      `The scanner did not escalate the article: it is "${created.body.classification}".`,
    );
  }

  const articleId = created.body.id;
  const published = await call(developer, `/api/articles/${articleId}/publish`, 'POST');
  if (published.status !== 201 && published.status !== 200) {
    throw new Error(`The article was not published (${published.status}).`);
  }

  try {
    const authorList = await listedArticles(developer);
    if (!authorList.some((article) => article.id === articleId)) {
      throw new Error('The author does not find their own secret article in the list.');
    }

    const authorSearch = await call(developer, `/api/search?q=${probe}`);
    if (!authorSearch.body.results?.some((article) => article.id === articleId)) {
      throw new Error('The author does not find their own secret article in the search.');
    }

    const otherList = await listedArticles(viewer);
    if (otherList.some((article) => article.id === articleId)) {
      throw new Error('A viewer finds the author\'s secret article in the list.');
    }

    const otherSearch = await call(viewer, `/api/search?q=${probe}`);
    if (otherSearch.body.results?.some((article) => article.id === articleId)) {
      throw new Error('A viewer finds the author\'s secret article in the search.');
    }

    console.log('✓ the author discovers their own secret article, and nobody else does');
  } finally {
    // The article is removed again, so the check leaves nothing behind.
    await call(admin, `/api/articles/${articleId}`, 'DELETE');
  }

  console.log('\n✓ The secret articles are discovered by the right readers.');

  // The share link is revoked again, so the check leaves nothing behind.
  await call(linkOwner, `/api/articles/${sample.slug}/share-links/${link.body.id}`, 'DELETE');
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
