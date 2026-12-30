/* eslint-disable no-console */
/**
 * Verify the admin console.
 *
 * Signs in as the administrator through the real PKCE flow, then exercises
 * the endpoints the console depends on:
 *
 *   - the user list, with its counts and grants
 *   - the client-access list
 *   - the audit log
 *   - the near-duplicate tag view
 *   - a role pin, and unpinning it again
 *
 * The role pin is applied to a throwaway account and undone before the
 * script exits, so it leaves nothing behind.
 *
 * The clients and the project it creates are deleted through the API
 * (which is a soft delete, so the rows would stay behind as tombstones)
 * and then purged, so the database is as it was found.
 *
 * Run with: npm run verify:admin
 */
const crypto = require('crypto');
const { purge } = require('./purge');
const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-admin.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID || 'iqz-kb-web';
const REDIRECT = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
const API = process.env.API_URL || 'http://localhost:3000/api';

/**
 * The accounts the script signs in as.
 *
 * The passwords default to the seeded development fixtures and can be
 * overridden from the environment. The script refuses to run against a
 * production environment in any case.
 */
const ADMIN = {
  username: process.env.ADMIN_USERNAME || 'admin@iqz.test',
  password: process.env.ADMIN_PASSWORD || 'adminpass123',
};

const DEVELOPER = {
  username: process.env.VERIFY_USERNAME || 'dev@iqz.test',
  password: process.env.VERIFY_PASSWORD || 'dev123',
};

function base64url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Sign in through the authorization-code + PKCE flow.
 *
 * This is the same exchange the browser performs. Direct access grants are
 * not used, because they are off in this realm: turning them on would
 * change the realm's configuration just to run a test.
 */
async function signIn(username, password) {
  const verifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  const state = base64url(crypto.randomBytes(16));

  // Keycloak's login flow is a session, so the cookie from the first hop
  // has to come back with the credential post.
  const jar = new Map();
  const absorb = (response) => {
    for (const raw of response.headers.getSetCookie?.() ?? []) {
      const [pair] = raw.split(';');
      const index = pair.indexOf('=');
      jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
    }
  };
  const cookieHeader = () =>
    [...jar.entries()].map(([key, value]) => `${key}=${value}`).join('; ');

  const authorizeUrl =
    `${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/auth` +
    `?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT)}` +
    `&response_type=code&scope=openid%20profile%20email&state=${state}` +
    `&code_challenge=${challenge}&code_challenge_method=S256`;

  const page = await fetch(authorizeUrl, { redirect: 'manual' });
  absorb(page);
  const html = await page.text();

  const formMatch =
    html.match(/action="([^"]+)"[^>]*id="kc-form-login"/) ||
    html.match(/<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/);

  if (!formMatch) throw new Error('The Keycloak login form was not found.');

  const action = new URL(formMatch[1].replace(/&amp;/g, '&'), page.url).href;

  const authenticated = await fetch(action, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookieHeader(),
    },
    body: new URLSearchParams({ username, password, credentialId: '' }),
  });
  absorb(authenticated);

  const location = authenticated.headers.get('location');
  if (!location) {
    // The realm's sign-in page is not printed: it echoes the submitted
    // username back into the form. Only the error the page itself shows
    // is kept, and only when there is one.
    const body = await authenticated.text();
    const message = body.match(/id="input-error[^"]*"[^>]*>([^<]+)/);
    throw new Error(
      'Sign-in failed: ' + (message ? redact(message[1], 120) : 'the realm returned no redirect'),
    );
  }

  const code = new URL(location).searchParams.get('code');
  if (!code) throw new Error('The sign-in redirect carried no authorization code.');

  const tokenResponse = await fetch(
    `${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: CLIENT_ID,
        code,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
      }),
    },
  );

  const json = await tokenResponse.json();
  if (!json.access_token) {
    // The token response is not printed. On a failure it carries the
    // realm's error, and on anything else it carries tokens.
    throw new Error(`The token exchange failed: ${redact(json?.error ?? 'no access token', 80)}`);
  }

  return json.access_token;
}

async function api(token, path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });

  const text = await response.text();
  const body = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const message = body?.message;
    throw new Error(
      `${options.method ?? 'GET'} ${path} → ${response.status} ` +
        (Array.isArray(message) ? redact(message.join(' '), 200) : redact(message ?? '', 200)),
    );
  }

  return body;
}

function check(label, condition, detail = '') {
  const mark = condition ? '✓' : '✗';
  console.log(`  ${mark} ${label}${detail ? `: ${detail}` : ''}`);
  if (!condition) process.exitCode = 1;
}

(async () => {
  console.log('Verifying the admin console…\n');

  const token = await signIn(ADMIN.username, ADMIN.password);
  console.log('✓ signed in as the administrator\n');

  // --- users -------------------------------------------------------------
  const users = await api(token, '/admin/users');
  check('the user list is readable', Array.isArray(users) && users.length > 0, `${users.length} users`);

  const admin = users.find((u) => u.email === ADMIN.username);
  check('the administrator is in the list', Boolean(admin));
  check('the administrator has the admin role', admin?.role === 'admin');
  check(
    'every user carries its activity counts',
    users.every((u) => typeof u.articleCount === 'number' && typeof u.verificationCount === 'number'),
  );

  // --- client access -----------------------------------------------------
  const access = await api(token, '/admin/client-access');
  check('the access list is readable', Array.isArray(access), `${access.length} grants`);
  check(
    'every grant names its client',
    access.every((g) => Boolean(g.clientId) && Boolean(g.clientName)),
  );
  check(
    'grants say where they came from',
    access.every((g) => g.source === 'keycloak' || g.source === 'manual'),
  );

  // --- audit log ---------------------------------------------------------
  const audit = await api(token, '/admin/audit-log?limit=10');
  check('the audit log is readable', Array.isArray(audit.entries));
  check('the audit log reports a total', typeof audit.total === 'number', `${audit.total} entries`);

  const filtered = await api(token, '/admin/audit-log?action=article.publish&limit=5');
  check(
    'the audit log filters by action',
    filtered.entries.every((e) => e.action === 'article.publish'),
    `${filtered.total} publishes`,
  );

  // --- clients and projects ---------------------------------------------
  const adminClients = await api(token, '/admin/clients');
  check('the admin client list is readable', Array.isArray(adminClients), `${adminClients.length} clients`);
  check(
    'every client carries its counts',
    adminClients.every((c) => typeof c.articleCount === 'number' && typeof c.projectCount === 'number'),
  );

  // A client with articles cannot be deleted: the foreign key cascades,
  // and the articles would go with it. It has to be retired instead.
  const withArticles = adminClients.find((c) => c.articleCount > 0);

  if (withArticles) {
    let refused = false;
    let message = '';

    try {
      await api(token, `/clients/${withArticles.id}`, { method: 'DELETE' });
    } catch (error) {
      refused = true;
      message = error.message;
    }

    check('a client with articles cannot be deleted', refused);
    check('the refusal says why', /retire/i.test(message), message.slice(0, 90));
  }

  // A throwaway client with nothing attached can be deleted outright.
  const throwawayClient = await api(token, '/clients', {
    method: 'POST',
    body: JSON.stringify({
      slug: `verify-admin-${Date.now()}`,
      name: 'Verify Admin Throwaway',
      description: 'Created by verify-admin; deleted again below.',
      isActive: true,
    }),
  });

  check('a client can be created with a description', throwawayClient.description.length > 0);
  check('a client can be created active', throwawayClient.isActive !== false);

  const deleted = await api(token, `/clients/${throwawayClient.id}`, { method: 'DELETE' });
  check('a client with nothing attached can be deleted', deleted.ok === true);

  // A project can be edited, and the edit sticks.
  const projectClient = await api(token, '/clients', {
    method: 'POST',
    body: JSON.stringify({
      slug: `verify-admin-project-${Date.now()}`,
      name: 'Verify Admin Project Client',
    }),
  });

  /**
   * The project list.
   *
   * `/clients/projects` and `/clients/:id` are both two segments long, and
   * routes are matched in the order they are registered: so a client
   * route registered first would read "projects" as a client id and the
   * project list would disappear. This check is the guard on that
   * ordering.
   */
  const projectList = await api(token, '/clients/projects');
  check('the project list is a list', Array.isArray(projectList), `${projectList.length} projects`);

  const project = await api(token, '/clients/projects', {
    method: 'POST',
    body: JSON.stringify({
      clientId: projectClient.id,
      slug: 'verify-admin-project',
      name: 'Verify Admin Project',
      description: 'Before',
      repoUrl: 'https://gitlab.internal/verify/admin-project.git',
      techStack: ['java'],
      status: 'paused',
    }),
  });

  // Creation takes the same fields the edit form does.
  check('a project can be created with a status', project.status === 'paused');
  check('a project can be created with a repository URL', project.repoUrl?.includes('admin-project'));
  check('a project can be created with a tech stack', project.techStack.join(',') === 'java');
  check('a project can be created with a description', project.description === 'Before');

  const edited = await api(token, `/clients/projects/${project.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      name: 'Verify Admin Project (edited)',
      description: 'After',
      techStack: ['java', 'postgresql'],
      status: 'maintenance',
    }),
  });

  check('a project can be edited', edited.name === 'Verify Admin Project (edited)');
  check('the edit sticks', edited.description === 'After');
  check('the tech stack can be edited', edited.techStack.join(',') === 'java,postgresql');
  check('the status can be edited', edited.status === 'maintenance');

  // And it can be deleted, which removes the project on the way out.
  const removedProject = await api(token, `/clients/projects/${project.id}`, {
    method: 'DELETE',
  });
  check('a project with nothing attached can be deleted', removedProject.ok === true);

  await api(token, `/clients/${projectClient.id}`, { method: 'DELETE' });

  const afterDelete = await api(token, '/admin/clients');
  check(
    'the deleted client is gone',
    !afterDelete.some((c) => c.id === throwawayClient.id),
  );

  /**
   * The tombstones are removed.
   *
   * A delete is a soft delete, so the client and the project it made are
   * still there, stamped and invisible. The script is supposed to leave
   * the database as it found it, so it takes the tombstones with it.
   */
  await purge({
    clients: [throwawayClient.id, projectClient.id],
    projects: [project.id],
  });

  // --- tags --------------------------------------------------------------
  const nearDuplicates = await api(token, '/tags/near-duplicates');
  check('the near-duplicate view is readable', Array.isArray(nearDuplicates), `${nearDuplicates.length} pairs`);

  /**
   * A pair can be ignored, and the ignore can be taken back.
   *
   * "These two are not duplicates" is a decision a curator has to be
   * able to make, and to be able to unmake: the pair leaves the
   * worklist, and the decision is remembered rather than asked again.
   */
  if (Array.isArray(nearDuplicates) && nearDuplicates.length > 0) {
    const pair = nearDuplicates[0];
    const isSame = (candidate) =>
      candidate.tag.id === pair.tag.id && candidate.canonical.id === pair.canonical.id;

    const ignored = await api(token, '/tags/near-duplicates/ignore', {
      method: 'POST',
      body: JSON.stringify({ tagId: pair.tag.id, canonicalTagId: pair.canonical.id }),
    });
    check('a near-duplicate pair can be ignored', ignored.ok === true);

    const afterIgnore = await api(token, '/tags/near-duplicates');
    check(
      'the ignored pair leaves the worklist',
      !afterIgnore.some(isSame),
    );

    const ignoredList = await api(token, '/tags/near-duplicates/ignored');
    check('the ignored pair is remembered', ignoredList.some(isSame), `${ignoredList.length} ignored`);

    const undone = await api(
      token,
      `/tags/near-duplicates/ignore?tagId=${pair.tag.id}&canonicalTagId=${pair.canonical.id}`,
      { method: 'DELETE' },
    );
    check('the ignore can be taken back', undone.ok === true);

    const afterUndo = await api(token, '/tags/near-duplicates');
    check('the pair is back on the worklist', afterUndo.some(isSame));

    const ignoredAfter = await api(token, '/tags/near-duplicates/ignored');
    check('it is off the ignored list again', !ignoredAfter.some(isSame));
  } else {
    console.log('- skipped the ignore checks: there are no near-duplicate pairs');
  }

  const tags = await api(token, '/tags');
  check('the tag list is readable', Array.isArray(tags) && tags.length > 0, `${tags.length} tags`);

  // --- a role pin, undone ------------------------------------------------
  // Applied to a throwaway account so the test leaves nothing behind.
  const throwaway = users.find((u) => u.email?.startsWith('perf-') || u.role === 'viewer');

  if (throwaway) {
    const originalRole = throwaway.role;

    const pinned = await api(token, `/admin/users/${throwaway.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'editor' }),
    });

    check('a role can be pinned locally', pinned.role === 'editor', `was ${originalRole}`);
    check('the pin is reported as such', pinned.roleOverridden === true);

    const unpinned = await api(token, `/admin/users/${throwaway.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ role: null }),
    });

    check('the pin can be removed', unpinned.roleOverridden === false, `back to ${unpinned.role}`);
  } else {
    console.log('  – no throwaway account to pin a role on; skipped');
  }

  // --- the console is administrator-only ---------------------------------
  const developerToken = await signIn(DEVELOPER.username, DEVELOPER.password);

  const refused = await fetch(`${API}/admin/users`, {
    headers: { Authorization: `Bearer ${developerToken}` },
  });

  check(
    'a developer is refused the admin endpoints',
    refused.status === 403,
    `HTTP ${refused.status}`,
  );

  console.log('');
  if (process.exitCode) {
    console.log('✗ the admin console did not verify');
  } else {
    console.log('✓ the admin console verified');
  }
})().catch((error) => {
  console.error('\n✗ ' + describeError(error).message);
  process.exit(1);
});
