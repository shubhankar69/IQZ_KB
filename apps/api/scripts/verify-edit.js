/* eslint-disable no-console */
/**
 * Verify the article edit flow.
 *
 * Signs in through Keycloak using the same authorization-code + PKCE flow
 * the browser uses, then exercises the endpoints the article editor hits:
 *
 *   1. GET   /api/articles/:slug/revisions
 *   2. PATCH /api/articles/:id   (the exact payload the editor sends)
 *   3. GET   /api/articles/:slug  (confirm the change landed)
 *   4. GET   /api/articles/:slug/revisions (confirm a version was recorded)
 *
 * The original content is restored before it exits.
 *
 * By default it edits an article the signed-in user wrote. Set
 * TARGET_SLUG to edit a specific article instead, useful for checking
 * that an editor can revise an article they did not write.
 *
 *   node apps/api/scripts/verify-edit.js
 *   VERIFY_USER=editor@iqz.test VERIFY_PASSWORD=… TARGET_SLUG=my-article node apps/api/scripts/verify-edit.js
 */
const path = require('path');
const { purge } = require('./purge');
const { createHash, randomBytes } = require('node:crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-edit.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.VITE_KEYCLOAK_CLIENT_ID || 'iqz-kb-web';
const APP_URL = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
const API = process.env.API_URL || 'http://localhost:3000';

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
  console.log('✓ signed in through Keycloak (authorization code + PKCE)');

  const me = await call(token, 'GET', '/api/auth/me');
  console.log(`✓ GET /api/auth/me → ${me.status} (role ${me.body.user.role})`);

  /**
   * The candidates, one page at a time.
   *
   * The list endpoint returns a page, and it is ordered by when the
   * article was last touched. A knowledge base with a few hundred articles
   * (which is what the performance seed makes) buries the handful written
   * by the signed-in user well past the first page, and the script would
   * report "no editable article" for a user who has several. So the pages
   * are walked until the list runs out.
   */
  async function candidates(status) {
    const found = [];
    const limit = 200;

    for (let offset = 0; ; offset += limit) {
      const page = await call(
        token,
        'GET',
        `/api/articles?status=${status}&limit=${limit}&offset=${offset}`,
      );
      if (page.status !== 200) break;
      if (!Array.isArray(page.body) || page.body.length === 0) break;

      found.push(...page.body);
      if (page.body.length < limit) break;
    }

    return found;
  }

  /**
   * The target has to be one this user may edit: their own article, or an
   * editor/admin for anyone's. The list endpoint returns summaries, and a
   * summary names its author, so the candidates are narrowed on the list
   * and only the one that is opened in full.
   *
   * It used to open every candidate one by one, on the belief that a
   * summary carries no author. It does. On a knowledge base of any size
   * that was a thousand requests to find an article, which is a thousand
   * requests past the route's rate limit: the script was refused by the
   * throttle before it reached the article it was checking.
   */
  let article = null;

  if (process.env.TARGET_SLUG) {
    const forced = await call(token, 'GET', `/api/articles/${process.env.TARGET_SLUG}`);
    if (forced.status !== 200) {
      throw new Error(`TARGET_SLUG is not readable (${forced.status}).`);
    }
    article = forced.body;
  } else {
    const published = await candidates('published');
    const drafts = await candidates('draft');

    const mine = [...published, ...drafts].filter(
      (candidate) => candidate.authorId === me.body.user.id,
    );

    for (const candidate of mine) {
      const full = await call(token, 'GET', `/api/articles/${candidate.slug}`);
      if (full.status === 200) {
        article = full.body;
        break;
      }
    }
  }

  /**
   * No article of their own: make one.
   *
   * The point of the script is to edit an article the signed-in user
   * wrote, and the check that matters (an author may revise their own)
   * needs such an article to exist. A knowledge base seeded by a
   * performance run may hold none, so rather than report a failure that is
   * really about the seed, the script writes the one it needs.
   */
  let throwaway = false;

  if (!article) {
    const created = await call(token, 'POST', '/api/articles', {
      title: `Verification article ${Date.now()}`,
      symptom: 'Created by verify-edit.js',
      rootCause: 'Created by verify-edit.js',
      solutionMd: 'Created by verify-edit.js',
      classification: 'general_knowledge',
      tags: [],
    });

    if (created.status !== 201 && created.status !== 200) {
      // The article body is not printed: it is article content, and this
      // script's output is read by whoever can see the terminal or the
      // build log.
      console.log('  body:', summarize(created.body));
      throw new Error('Could not create an article to edit.');
    }

    article = created.body;
    throwaway = true;
  }

  console.log(
    `✓ target: "${article.title}" (${article.slug}), status ${article.status}, ` +
      `author ${article.authorName ?? article.authorId}`,
  );

  // 1. The revision history, before the edit.
  const before = await call(token, 'GET', `/api/articles/${article.slug}/revisions`);
  console.log(`✓ GET revisions → ${before.status}, ${before.body.length} revision(s)`);

  // 2. The exact payload the editor sends. clientId and projectId are sent
  //    as null when the attribution is cleared, which the API must accept.
  const payload = {
    title: article.title,
    symptom: `${article.symptom} (verification)`,
    errorSignature: article.errorSignature,
    rootCause: article.rootCause,
    solutionMd: article.solutionMd,
    classification: article.classification,
    clientId: article.clientId ?? null,
    projectId: article.projectId ?? null,
    versionScope: article.versionScope ?? undefined,
    tags: article.tags.map((t) => ({ slug: t.slug })),
    editSummary: 'Verification of the edit flow',
  };

  const patched = await call(token, 'PATCH', `/api/articles/${article.id}`, payload);
  console.log(`✓ PATCH article → ${patched.status}`);
  if (patched.status !== 200) {
    console.log('  body:', summarize(patched.body));
    throw new Error('PATCH failed');
  }

  // 3. The change landed.
  const after = await call(token, 'GET', `/api/articles/${article.slug}`);
  const changed = after.body.symptom.includes('(verification)');
  console.log(`✓ GET article → ${after.status}, change persisted: ${changed}`);
  if (!changed) throw new Error('The edit did not persist.');

  // 4. A version was recorded, with the edit summary.
  const revisions = await call(token, 'GET', `/api/articles/${article.slug}/revisions`);
  const newest = revisions.body[0];
  console.log(`✓ GET revisions → ${revisions.status}, ${revisions.body.length} revision(s)`);
  /**
   * The editor's name and the summary are not printed.
   *
   * The name is personal data. The summary is free text an editor wrote,
   * and on a real article it can be anything. The comparison is what the
   * check is for, so the comparison is what is printed.
   */
  console.log(
    `  newest: v${newest.revision}, editor recorded: ${Boolean(newest.editedByName)}, ` +
      `summary matches: ${newest.editSummary === 'Verification of the edit flow'}`,
  );
  if (newest.editSummary !== 'Verification of the edit flow') {
    throw new Error('The edit summary was not recorded.');
  }

  // 5. A field that can be cleared is cleared by sending null.
  //    The editor sends `null` when a person empties the box, and the
  //    version scope is the field they empty most often.
  const cleared = await call(token, 'PATCH', `/api/articles/${article.id}`, {
    versionScope: null,
  });
  const afterClear = await call(token, 'GET', `/api/articles/${article.slug}`);
  const isCleared = cleared.status === 200 && afterClear.body.versionScope === null;
  console.log(
    `✓ cleared the version scope → PATCH ${cleared.status}, ` +
      `versionScope ${JSON.stringify(afterClear.body.versionScope)}`,
  );
  if (!isCleared) throw new Error('The version scope could not be cleared.');

  // 6. The version scope is stored as a comma separated list, however it
  //    was written.
  const withScope = await call(token, 'PATCH', `/api/articles/${article.id}`, {
    versionScope: 'Spring Boot 3.2.x · Postgres 15',
  });
  const afterScope = await call(token, 'GET', `/api/articles/${article.slug}`);
  const normalised = afterScope.body.versionScope === 'Spring Boot 3.2.x, Postgres 15';
  console.log(
    `✓ normalised the version scope → PATCH ${withScope.status}, ` +
      `${JSON.stringify(afterScope.body.versionScope)}`,
  );
  if (!normalised) throw new Error('The version scope was not normalised.');

  // 7. Restore the original content.
  const restore = await call(token, 'PATCH', `/api/articles/${article.id}`, {
    ...payload,
    symptom: article.symptom,
    editSummary: 'Restored after verification',
  });
  const restored = await call(token, 'GET', `/api/articles/${article.slug}`);
  const intact = restored.body.symptom === article.symptom;
  console.log(`✓ restored → PATCH ${restore.status}, content intact: ${intact}`);
  if (!intact) throw new Error('The original content was not restored.');

  // An article the script made is an article the script removes.
  if (throwaway) {
    const removed = await call(token, 'DELETE', `/api/articles/${article.id}`);
    console.log(`✓ removed the throwaway article → ${removed.status}`);

    /**
     * And the tombstone it left goes too.
     *
     * A delete is a soft delete, so the article is still there, stamped
     * and invisible. The script is supposed to leave the database as it
     * found it, so it takes the tombstone with it.
     */
    await purge({ articles: [article.id] });
  }

  console.log('\n✓ The article edit flow works end to end.');
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
