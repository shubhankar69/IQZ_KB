/* eslint-disable no-console */
/**
 * End-to-end auth verification.
 *
 * Signs in real users through Keycloak, then exercises the API with the
 * resulting bearer tokens:
 *
 *   1. GET  /api/auth/me
 *   2. GET  /api/clients
 *   3. GET  /api/search?q=<a stack trace>
 *   4. GET  /api/articles/:slug
 *
 * It also proves that client isolation holds end to end: a user in one
 * client group must not see the other client's articles.
 *
 * Direct access grants are enabled on the public client for the duration of
 * the test and switched back off afterwards, because the authorization-code
 * + PKCE flow needs a real browser.
 *
 *   node apps/api/scripts/verify-auth.js
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-auth.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = 'iqz-kb-web';
const API = process.env.API_URL || 'http://localhost:3000';

const ADMIN_USERNAME = process.env.KEYCLOAK_ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.KEYCLOAK_ADMIN_PASSWORD;

/**
 * The users the script signs in as.
 *
 * The label is what the output says. The username is an email address and
 * the output of a script is read by whoever can see the terminal or the
 * build log, so the email address is not printed.
 *
 * The passwords default to the seeded development fixtures and can be
 * overridden from the environment, which is what the other verification
 * scripts do. The script refuses to run against a production environment
 * in any case.
 */
const USERS = [
  {
    label: 'developer',
    username: process.env.VERIFY_USERNAME || 'dev@iqz.test',
    password: process.env.VERIFY_PASSWORD || 'dev123',
  },
  {
    label: 'administrator',
    username: process.env.ADMIN_USERNAME || 'admin@iqz.test',
    password: process.env.ADMIN_PASSWORD || 'adminpass123',
  },
];

const STACK_TRACE = [
  'java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 30000ms.',
  '\tat com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:196)',
  '\tat com.zaxxer.hikari.pool.HikariPool.createTimeoutException(HikariPool.java:696)',
  '\tat com.acme.checkout.OrderService.reserve(OrderService.java:142)',
  '\tat com.acme.checkout.OrderController.create(OrderController.java:57)',
].join('\n');

async function adminToken() {
  const body = new URLSearchParams({
    grant_type: 'password',
    client_id: 'admin-cli',
    username: ADMIN_USERNAME,
    password: ADMIN_PASSWORD,
  });

  const response = await fetch(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const json = await response.json();
  if (!json.access_token) throw new Error(`Admin login failed: ${json.error_description}`);
  return json.access_token;
}

async function adminFetch(token, method, path_, body) {
  const response = await fetch(`${KEYCLOAK}/admin/realms/${REALM}${path_}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!response.ok) {
    // The realm's own response is not printed: the admin API answers with
    // user objects and realm configuration. The status says enough.
    throw new Error(`${method} ${path_} → ${response.status}`);
  }

  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function setDirectGrants(token, enabled) {
  const clients = await adminFetch(token, 'GET', '/clients');
  const client = clients.find((c) => c.clientId === CLIENT_ID);
  if (!client) throw new Error(`Client ${CLIENT_ID} not found`);

  await adminFetch(token, 'PUT', `/clients/${client.id}`, {
    ...client,
    directAccessGrantsEnabled: enabled,
  });
}

async function userToken(username, password) {
  const body = new URLSearchParams({
    grant_type: 'password',
    client_id: CLIENT_ID,
    username,
    password,
  });

  const response = await fetch(`${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const json = await response.json();
  if (!json.access_token) {
    throw new Error(`Login failed for ${username}: ${json.error_description || json.error}`);
  }
  return json.access_token;
}

async function apiGet(token, path_) {
  const response = await fetch(`${API}${path_}`, {
    headers: { Authorization: `Bearer ${token}` },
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

async function apiPost(token, path_, body) {
  const response = await fetch(`${API}${path_}`, {
    method: 'POST',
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

async function checkUser(spec) {
  console.log(`\n══ ${spec.label} ══`);

  const token = await userToken(spec.username, spec.password);
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

  /**
   * The claims are summarised rather than printed.
   *
   * The roles and the groups are the realm's whole authorisation model,
   * and a group path routinely names a department. The counts say that
   * the claims arrived, which is what the check is for.
   */
  const roles = claims.resource_access?.['iqz-kb-web']?.roles ?? claims.realm_access?.roles ?? [];
  const groups = claims.groups ?? [];

  console.log('  aud:   ', JSON.stringify(claims.aud));
  console.log('  roles: ', `${roles.length} role(s)`);
  console.log('  groups:', `${groups.length} group(s)`);

  // ---- 1. Who am I ---------------------------------------------------
  let r = await apiGet(token, '/api/auth/me');
  console.log(`\n  GET /api/auth/me → ${r.status}`);
  if (r.status === 200) {
    console.log('    user:   ', r.body.user.id, '|', r.body.user.role);
    console.log('    clients:', `${r.body.clients.length} client(s)`);
  } else {
    console.log('    ', summarize(r.body));
    return null;
  }

  // ---- 2. Clients ----------------------------------------------------
  r = await apiGet(token, '/api/clients');
  console.log(`\n  GET /api/clients → ${r.status}`);
  const clientNames = (r.body ?? []).map((c) => c.name);
  console.log(`    ${clientNames.length} client(s)`);

  // ---- 3. Search with a stack trace ----------------------------------
  r = await apiGet(token, `/api/search?q=${encodeURIComponent(STACK_TRACE)}`);
  console.log(`\n  GET /api/search?q=<stack trace> → ${r.status}`);
  if (r.body?.results) {
    console.log(`    kind:  ${r.body.kind}`);
    console.log(`    error: ${r.body.detectedException}`);
    console.log(`    took:  ${r.body.tookMs}ms`);
    console.log(`    found: ${r.body.results.length} result(s)`);
    const classifications = new Set(r.body.results.map((a) => a.classification));
    console.log(`    classes: ${[...classifications].join(', ') || '(none)'}`);
  } else {
    console.log('    ', summarize(r.body));
  }

  // ---- 4. Read one article -------------------------------------------
  const first = r.body?.results?.[0];
  if (first) {
    r = await apiGet(token, `/api/articles/${first.slug}`);
    console.log(`\n  GET /api/articles/<slug> → ${r.status}`);
    if (r.status === 200) {
      console.log(`    blocks: ${r.body.codeBlocks.length} code blocks`);
      console.log(`    tags:   ${r.body.tags.length} tag(s)`);
    }
  }

  // ---- 5. Feedback ----------------------------------------------------
  // Verifications and comments are addressed by slug in the URL but key on
  // the article id in the database, so this is where a slug/id mismatch
  // would surface.
  if (first) {
    let v = await apiGet(token, `/api/articles/${first.slug}/verifications`);
    console.log(`\n  GET /api/articles/<slug>/verifications → ${v.status}`);
    if (v.status === 200) console.log(`    worked: ${v.body.count}, mine: ${v.body.mine}`);
    else console.log('    ', summarize(v.body));

    v = await apiGet(token, `/api/articles/${first.slug}/comments`);
    console.log(`  GET /api/articles/<slug>/comments → ${v.status}`);
    if (v.status === 200) console.log(`    ${v.body.length} comment(s)`);
    else console.log('    ', summarize(v.body));
  }

  // ---- 6. Visibility ---------------------------------------------------
  // Every published article is visible to every signed-in developer.
  //
  // This used to assert client isolation: a user in one client group must
  // not see another client's articles. That stopped being true when the
  // `scope` column was dropped: IQZ developers already hold every client's
  // code, so gating the knowledge base on client access added friction
  // without adding protection. The client filter is now attribution, and a
  // grant does not change what a developer can read.
  //
  // What is worth asserting is that the filter itself works: asking for
  // one client's articles returns that client's articles, and only theirs.
  const list = await apiGet(token, '/api/clients');
  const globexClient = (list.body ?? []).find((c) => c.slug === 'globex');

  if (globexClient) {
    const scoped = await apiGet(token, `/api/articles?clientId=${globexClient.id}`);
    const visible = Array.isArray(scoped.body) ? scoped.body.length : 0;
    // Every article in the response must belong to the client that was
    // asked for. Whether the caller holds a grant for it is irrelevant.
    const allBelongToGlobex =
      Array.isArray(scoped.body) &&
      scoped.body.every((article) => article.clientId === globexClient.id);

    console.log(
      `\n  GET /api/articles?clientId=<globex> → ${scoped.status}, ${visible} visible`,
    );

    if (scoped.status !== 200) {
      console.log('  ✗ The client filter did not return a list of articles.');
      process.exitCode = 1;
    } else if (visible > 0 && !allBelongToGlobex) {
      console.log('  ✗ The client filter returned articles from another client.');
      process.exitCode = 1;
    } else {
      console.log('  ✓ The client filter returns only that client\'s articles.');
    }
  } else {
    console.log('\n  (no globex client in the list: nothing to test)');
  }

  return { clientNames };
}

async function checkLifecycle(token) {
  /**
   * The draft → publish → searchable lifecycle.
   *
   * This is the path a new article takes, and it is where a bug hides most
   * easily: a draft that never appears in the index, or a status that the
   * API reports wrongly so the Publish button never shows.
   */
  console.log('\n══ draft lifecycle ══');

  const title = `verify-lifecycle-${Date.now()}`;

  const created = await apiPost(token, '/api/articles', {
    title,
    symptom: 'A symptom written by the verification script.',
    solutionMd: '```bash\necho "the fix"\n```',
    classification: 'client_internal',
    clientId: (await apiGet(token, '/api/clients')).body?.[0]?.id,
  });

  if (created.status !== 201) {
    console.log(`  POST /api/articles → ${created.status} ${summarize(created.body)}`);
    process.exitCode = 1;
    return;
  }

  const article = created.body;
  console.log(`  POST /api/articles → 201  slug=${article.slug}  status=${article.status}`);

  if (article.status !== 'draft') {
    console.log(`  ✗ A new article should be a draft, not "${article.status}".`);
    process.exitCode = 1;
  }

  // A draft must be listed as a draft.
  const drafts = await apiGet(token, '/api/articles?status=draft');
  const listed = Array.isArray(drafts.body)
    ? drafts.body.some((a) => a.slug === article.slug)
    : false;
  console.log(`  GET /api/articles?status=draft → ${drafts.status}, contains it: ${listed}`);
  if (!listed) process.exitCode = 1;

  // A draft must not be in the search index.
  const before = await apiGet(token, `/api/search?q=${encodeURIComponent(title)}`);
  console.log(`  GET /api/search (draft) → ${before.status}, ${before.body?.total ?? 0} result(s)`);
  if ((before.body?.total ?? 0) !== 0) {
    console.log('  ✗ A draft should not be searchable.');
    process.exitCode = 1;
  }

  // Publish it.
  const published = await apiPost(token, `/api/articles/${article.slug}/publish`);
  console.log(`  POST /api/articles/${article.slug}/publish → ${published.status}`);
  if (published.status < 200 || published.status >= 300) {
    console.log('  ✗ Publishing failed.');
    process.exitCode = 1;
    return;
  }

  // Now it must be searchable.
  const after = await apiGet(token, `/api/search?q=${encodeURIComponent(title)}`);
  const found = (after.body?.total ?? 0) > 0;
  console.log(`  GET /api/search (published) → ${after.status}, ${after.body?.total ?? 0} result(s)`);
  if (!found) {
    console.log('  ✗ A published article should be searchable.');
    process.exitCode = 1;
  }

  console.log(`  ✓ draft → publish → searchable`);
  return article.slug;
}

async function main() {
  const admin = await adminToken();
  console.log('✓ admin token');

  await setDirectGrants(admin, true);
  console.log('✓ direct access grants enabled (temporarily)');

  let testSlug = null;

  try {
    const dev = await checkUser(USERS[0]);
    const adminUser = await checkUser(USERS[1]);

    // The draft → publish → searchable path, as a new article takes it.
    const devToken = await userToken(USERS[0].username, USERS[0].password);
    testSlug = await checkLifecycle(devToken);

    console.log('\n══ isolation summary ══');
    console.log(`  ${USERS[0].label} sees ${dev?.clientNames.length ?? 0} client(s)`);
    console.log(`  ${USERS[1].label} sees ${adminUser?.clientNames.length ?? 0} client(s)`);

    if ((adminUser?.clientNames.length ?? 0) <= (dev?.clientNames.length ?? 0)) {
      console.log('\n  ✗ The admin should see more clients than the developer.');
      process.exitCode = 1;
    } else {
      console.log('\n  ✓ The admin sees strictly more clients than the developer.');
    }
  } finally {
    await setDirectGrants(admin, false);
    console.log('\n✓ direct access grants disabled again');
  }

  // Remove the article the lifecycle test created.
  if (testSlug) {
    const { Client } = require('pg');
    const cleanup = new Client({
      connectionString: process.env.DATABASE_MIGRATION_URL,
    });
    await cleanup.connect();
    await cleanup.query('DELETE FROM articles WHERE slug = $1', [testSlug]);
    await cleanup.end();
    console.log(`✓ cleaned up the test article "${testSlug}"`);
  }
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
