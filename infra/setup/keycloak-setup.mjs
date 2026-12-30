#!/usr/bin/env node
/**
 * Configure a Keycloak realm for IQZ KB.
 *
 * Creates (or updates, idempotently):
 *   - client roles on `iqz-kb-web`: admin, editor, developer, viewer
 *   - groups: client-acme, client-globex
 *   - the public client `iqz-kb-web` (PKCE S256 + audience mapper)
 *   - the client scope `iqz-kb-groups` (groups → `groups` claim)
 *   - four test users
 *   - the session settings: refresh-token rotation and a bounded idle
 *     timeout
 *
 * Usage:
 *   node infra/setup/keycloak-setup.mjs
 *
 * Authentication, in order of precedence:
 *
 *   1. KEYCLOAK_ADMIN_TOKEN             a ready-made admin bearer token
 *   2. KEYCLOAK_ADMIN_USERNAME/PASSWORD a realm-admin account (password grant)
 *   3. KEYCLOAK_ADMIN_CLIENT_ID/SECRET  a service account (client_credentials)
 *
 * The username and password are those of the *master* realm's
 * administrator: `admin-cli` against `master`, which is a different login
 * from the application realm's users. They are read from the repository's
 * `.env` when it is set there.
 *
 * Environment:
 *   KEYCLOAK_BASE_URL   default http://localhost:8080
 *   KEYCLOAK_REALM      default dev-realm
 *   KEYCLOAK_APP_URL    default http://localhost:5173, the SPA origin
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// The repository's `.env`, so the master-realm administrator can be set
// there once rather than passed on every invocation.
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env') });

const BASE_URL = (process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080').replace(
  /\/$/,
  '',
);
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const APP_URL = (process.env.KEYCLOAK_APP_URL || 'http://localhost:5173').replace(
  /\/$/,
  '',
);

const CLIENT_ID = 'iqz-kb-web';
const SCOPE_NAME = 'iqz-kb-groups';

const ROLES = [
  ['admin', 'Full access: manage users, clients, taxonomy, and access grants'],
  ['editor', 'Publish, curate the tag taxonomy, flag articles outdated'],
  ['developer', 'Create and publish articles, verify fixes, attach files'],
  ['viewer', 'Read and search only'],
];

const GROUPS = ['client-acme', 'client-globex'];

const USERS = [
  {
    username: 'admin@iqz.test',
    password: 'adminpass123',
    firstName: 'IQZ',
    lastName: 'Admin',
    roles: ['admin'],
    groups: ['/client-acme', '/client-globex'],
  },
  {
    username: 'editor@iqz.test',
    password: 'editorpass123',
    firstName: 'IQZ',
    lastName: 'Editor',
    roles: ['editor'],
    groups: ['/client-acme'],
  },
  {
    username: 'dev@iqz.test',
    password: 'dev123',
    firstName: 'Dev',
    lastName: 'User',
    roles: ['developer'],
    groups: ['/client-acme'],
  },
  {
    username: 'viewer@iqz.test',
    password: 'viewerpass123',
    firstName: 'Read',
    lastName: 'Only',
    roles: ['viewer'],
    groups: ['/client-acme'],
  },
];

// ---------------------------------------------------------------------------

async function api(token, method, path, body) {
  const response = await fetch(`${BASE_URL}/admin/realms/${REALM}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`${method} ${path} → ${response.status} ${detail.slice(0, 400)}`);
  }

  if (response.status === 204) return null;

  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function authenticate() {
  if (process.env.KEYCLOAK_ADMIN_TOKEN) {
    return { token: process.env.KEYCLOAK_ADMIN_TOKEN, via: 'KEYCLOAK_ADMIN_TOKEN' };
  }

  const username = process.env.KEYCLOAK_ADMIN_USERNAME;
  const password = process.env.KEYCLOAK_ADMIN_PASSWORD;

  if (username && password) {
    const body = new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username,
      password,
    });

    const response = await fetch(
      `${BASE_URL}/realms/master/protocol/openid-connect/token`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
    );

    const json = await response.json();
    if (!json.access_token) {
      throw new Error(
        `Admin login failed: ${json.error_description || json.error || response.status}`,
      );
    }

    return { token: json.access_token, via: `password grant (${username})` };
  }

  const clientId = process.env.KEYCLOAK_ADMIN_CLIENT_ID;
  const clientSecret = process.env.KEYCLOAK_ADMIN_CLIENT_SECRET;

  if (clientId && clientSecret) {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    });

    const response = await fetch(
      `${BASE_URL}/realms/${REALM}/protocol/openid-connect/token`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body },
    );

    const json = await response.json();
    if (!json.access_token) {
      throw new Error(
        `Service account login failed: ${json.error_description || json.error || response.status}`,
      );
    }

    return { token: json.access_token, via: `client_credentials (${clientId})` };
  }

  throw new Error(
    'No admin credentials. Set one of:\n' +
      '  KEYCLOAK_ADMIN_TOKEN\n' +
      '  KEYCLOAK_ADMIN_USERNAME + KEYCLOAK_ADMIN_PASSWORD\n' +
      '  KEYCLOAK_ADMIN_CLIENT_ID + KEYCLOAK_ADMIN_CLIENT_SECRET',
  );
}

const done = [];
const skipped = [];

/**
 * The session settings of the realm.
 *
 * `revokeRefreshToken` with `refreshTokenMaxReuse: 0` makes the realm
 * rotate the refresh token: every refresh issues a new one and revokes
 * the old. A refresh token that was copied is therefore worthless as
 * soon as the real client refreshes, and reusing it is refused rather
 * than accepted (IQZ-012).
 *
 * The idle timeout bounds how long a session survives without a request.
 * Thirty minutes is short enough to matter and long enough that the
 * token refresh, which counts as activity, keeps an open tab signed in.
 */
const SESSION_SETTINGS = {
  revokeRefreshToken: true,
  refreshTokenMaxReuse: 0,
  ssoSessionIdleTimeout: 1800,
};

async function ensureSessionSettings(token) {
  const realm = await api(token, 'GET', '');

  const changes = Object.entries(SESSION_SETTINGS).filter(
    ([key, value]) => realm[key] !== value,
  );

  if (changes.length === 0) {
    skipped.push('realm session settings');
    return;
  }

  await api(token, 'PUT', '', { ...realm, ...SESSION_SETTINGS });

  done.push(
    `realm session settings (${changes.map(([key, value]) => `${key}=${value}`).join(', ')})`,
  );
}

async function ensureGroup(token, name) {
  const groups = await api(token, 'GET', '/groups');
  if (groups.some((g) => g.path === `/${name}`)) {
    skipped.push(`group ${name}`);
    return;
  }

  await api(token, 'POST', '/groups', { name, path: `/${name}` });
  done.push(`group ${name}`);
}

async function ensureScope(token) {
  const scopes = await api(token, 'GET', '/client-scopes');
  let scope = scopes.find((s) => s.name === SCOPE_NAME);

  if (!scope) {
    scope = await api(token, 'POST', '/client-scopes', {
      name: SCOPE_NAME,
      description:
        'Exposes Keycloak groups so the API can map them to client access grants',
      protocol: 'openid-connect',
      attributes: {
        'include.in.token.scope': 'true',
        'display.on.consent.screen': 'false',
      },
      protocolMappers: [
        {
          name: 'groups',
          protocol: 'openid-connect',
          protocolMapper: 'oidc-group-membership-mapper',
          consentRequired: false,
          config: {
            'full.path': 'false',
            'id.token.claim': 'false',
            'access.token.claim': 'true',
            'userinfo.token.claim': 'true',
            'claim.name': 'groups',
          },
        },
      ],
    });
    done.push(`client scope ${SCOPE_NAME}`);
  } else {
    skipped.push(`client scope ${SCOPE_NAME}`);
  }

  return scope;
}

async function ensureClient(token, scope) {
  const clients = await api(token, 'GET', '/clients');
  let client = clients.find((c) => c.clientId === CLIENT_ID);

  const audienceMapper = {
    name: 'audience',
    protocol: 'openid-connect',
    protocolMapper: 'oidc-audience-mapper',
    consentRequired: false,
    config: {
      'included.client.audience': CLIENT_ID,
      'id.token.claim': 'false',
      'access.token.claim': 'true',
    },
  };

  if (!client) {
    await api(token, 'POST', '/clients', {
      clientId: CLIENT_ID,
      name: 'IQZ KB Web',
      description:
        'Public client. The SPA performs the authorization-code + PKCE exchange directly against Keycloak and holds the resulting access token.',
      enabled: true,
      clientAuthenticatorType: 'client-secret',
      publicClient: true,
      standardFlowEnabled: true,
      implicitFlowEnabled: false,
      directAccessGrantsEnabled: false,
      serviceAccountsEnabled: false,
      redirectUris: [`${APP_URL}/login`, `${APP_URL}/*`],
      webOrigins: [APP_URL],
      attributes: {
        'pkce.code.challenge.method': 'S256',
        'post.logout.redirect.uris': `${APP_URL}/*`,
      },
      protocolMappers: [audienceMapper],
    });

    // Keycloak answers a client creation with 201 and an empty body, so the
    // new client has to be read back.
    const refreshed = await api(token, 'GET', '/clients');
    client = refreshed.find((c) => c.clientId === CLIENT_ID);

    if (!client) {
      throw new Error(
        `The client "${CLIENT_ID}" was not created. The token may lack ` +
          '`manage-clients` in this realm.',
      );
    }

    done.push(`client ${CLIENT_ID}`);
  } else {
    skipped.push(`client ${CLIENT_ID}`);
  }

  // Make sure the audience mapper is on the client.
  const mappers = client.protocolMappers ?? [];
  if (!mappers.some((m) => m.name === 'audience')) {
    await api(token, 'PUT', `/clients/${client.id}`, {
      ...client,
      protocolMappers: [...mappers, audienceMapper],
    });
    done.push(`audience mapper on ${CLIENT_ID}`);
  }

  // Attach the groups scope as a default client scope. Keycloak 26 splits
  // assigned scopes into `default-client-scopes` and `optional-client-scopes`,
  // and assignment is a PUT with the scope id in the path.
  const defaults = await api(token, 'GET', `/clients/${client.id}/default-client-scopes`);

  if (!defaults.some((s) => s.id === scope.id)) {
    await api(token, 'PUT', `/clients/${client.id}/default-client-scopes/${scope.id}`);
    done.push(`attached ${SCOPE_NAME} to ${CLIENT_ID}`);
  } else {
    skipped.push(`${SCOPE_NAME} on ${CLIENT_ID}`);
  }

  return client;
}

async function ensureUser(token, clientId, spec) {
  const existing = await api(
    token,
    'GET',
    `/users?username=${encodeURIComponent(spec.username)}&exact=true`,
  );

  /**
   * Keycloak refuses to authenticate a user whose profile is incomplete:
   * the default user profile requires username, email, firstName and
   * lastName. Users created without a name fail at sign-in with
   * "Account is not fully set up", so the profile is topped up here.
   */
  const profile = {
    email: spec.username,
    emailVerified: true,
    firstName: spec.firstName,
    lastName: spec.lastName,
    enabled: true,
  };

  if (existing.length > 0) {
    const user = existing[0];
    const needsUpdate =
      user.email !== profile.email ||
      !user.emailVerified ||
      user.firstName !== profile.firstName ||
      user.lastName !== profile.lastName;

    if (needsUpdate) {
      await api(token, 'PUT', `/users/${user.id}`, { ...user, ...profile });
      done.push(`updated profile: ${spec.username}`);
    } else {
      skipped.push(`user ${spec.username}`);
    }

    await assignClientRoles(token, user.id, clientId, spec);
    await assignGroups(token, user.id, spec);

    return;
  }

  await api(token, 'POST', '/users', {
    username: spec.username,
    ...profile,
    credentials: [{ type: 'password', value: spec.password, temporary: false }],
    groups: spec.groups,
  });

  // Read the id back. Keycloak answers a user creation with 201 and an
  // empty body.
  const refreshed = await api(
    token,
    'GET',
    `/users?username=${encodeURIComponent(spec.username)}&exact=true`,
  );
  const created = refreshed[0];

  if (created) {
    await assignClientRoles(token, created.id, clientId, spec);
    await assignGroups(token, created.id, spec);
  }

  done.push(`user ${spec.username} (${spec.roles.join(', ')})`);
}

/**
 * Join the user to their client groups.
 *
 * Group membership on the create payload is not reliably applied either, and
 * the groups are what become client-access grants in IQZ KB: a user in
 * `client-acme` sees that client's articles.
 */
async function assignGroups(token, userId, spec) {
  const current = await api(token, 'GET', `/users/${userId}/groups`);
  const have = new Set(current.map((g) => g.path));
  const missing = spec.groups.filter((path) => !have.has(path));

  for (const path of missing) {
    // The group path is part of the URL, so it has to be encoded.
    await api(token, 'PUT', `/users/${userId}/groups/${encodeURIComponent(path)}`);
  }

  if (missing.length > 0) {
    done.push(`groups for ${spec.username}: ${missing.join(', ')}`);
  }
}

/**
 * Assign realm roles explicitly.
 *
 * The `realmRoles` field on a user-creation payload is not reliably applied,
 * and a user with no realm role ends up with `viewer` (the API's safe
 * default) because the token carries no role to read.
 */
/**
 * Create the roles on the `iqz-kb-web` client.
 *
 * Client roles rather than realm roles: the realm is shared with other
 * applications, and generic names like `admin` or `viewer` would sit in it
 * next to everyone else's. A client role is namespaced to the client, so
 * `iqz-kb-web:admin` is unambiguous.
 */
async function ensureClientRoles(token, clientId) {
  const existing = await api(token, 'GET', `/clients/${clientId}/roles`);
  const have = new Set(existing.map((r) => r.name));

  for (const [name, description] of ROLES) {
    if (have.has(name)) {
      skipped.push(`client role ${name}`);
      continue;
    }

    await api(token, 'POST', `/clients/${clientId}/roles`, { name, description });
    done.push(`client role ${name}`);
  }
}

/**
 * Assign the client roles to a user.
 */
async function assignClientRoles(token, userId, clientId, spec) {
  const assigned = await api(
    token,
    'GET',
    `/users/${userId}/role-mappings/clients/${clientId}`,
  );
  const have = new Set(assigned.map((r) => r.name));
  const missing = spec.roles.filter((role) => !have.has(role));

  if (missing.length === 0) return;

  // The role id has to travel with the name. Keycloak answers
  // "Role not found" when only the name is supplied.
  const clientRoles = await api(token, 'GET', `/clients/${clientId}/roles`);
  const payload = missing.map((name) => {
    const role = clientRoles.find((r) => r.name === name);
    if (!role) throw new Error(`Client role "${name}" does not exist`);
    return { id: role.id, name: role.name };
  });

  await api(token, 'POST', `/users/${userId}/role-mappings/clients/${clientId}`, payload);

  done.push(`roles for ${spec.username}: ${missing.join(', ')}`);
}

/**
 * Remove the realm roles this setup created in an earlier run.
 *
 * They are only deleted once every user holds the equivalent client role,
 * so nothing is left without a role mid-migration.
 */
async function removeLegacyRealmRoles(token, clientId) {
  const realmRoles = await api(token, 'GET', '/roles');
  const ours = realmRoles.filter((r) => ROLES.some(([name]) => name === r.name));

  if (ours.length === 0) {
    skipped.push('legacy realm roles (already removed)');
    return;
  }

  const users = await api(token, 'GET', '/users');
  const stillHeld = new Set();

  // Strip the realm role mappings first. Keycloak will not delete a role
  // that is still assigned. A mapping is only removed from a user who
  // already holds the equivalent client role.
  for (const user of users) {
    const mappings = await api(
      token,
      'GET',
      `/users/${user.id}/role-mappings/realm`,
    );
    const toRemove = mappings.filter((m) => ours.some((r) => r.id === m.id));

    if (toRemove.length === 0) continue;

    const clientMappings = await api(
      token,
      'GET',
      `/users/${user.id}/role-mappings/clients/${clientId}`,
    );
    const clientRoleNames = new Set(clientMappings.map((r) => r.name));

    const safe = toRemove.filter((m) => clientRoleNames.has(m.name));
    const unsafe = toRemove.filter((m) => !clientRoleNames.has(m.name));

    if (safe.length > 0) {
      await api(token, 'DELETE', `/users/${user.id}/role-mappings/realm`, safe);
      done.push(
        `realm role ${safe.map((r) => r.name).join(', ')} removed from ${user.username}`,
      );
    }

    for (const mapping of unsafe) stillHeld.add(mapping.name);
  }

  // Now delete the realm roles that nobody holds.
  for (const role of ours) {
    if (stillHeld.has(role.name)) {
      skipped.push(`legacy realm role ${role.name} (still held by someone)`);
      continue;
    }

    await api(token, 'DELETE', `/roles/${encodeURIComponent(role.name)}`);
    done.push(`removed legacy realm role ${role.name}`);
  }
}

async function main() {
  console.log(`Target: ${BASE_URL} · realm "${REALM}" · app origin ${APP_URL}`);

  const { token, via } = await authenticate();
  console.log(`Authenticated via ${via}.\n`);

  for (const name of GROUPS) {
    await ensureGroup(token, name);
  }

  const scope = await ensureScope(token);
  const client = await ensureClient(token, scope);

  await ensureClientRoles(token, client.id);

  for (const spec of USERS) {
    await ensureUser(token, client.id, spec);
  }

  await removeLegacyRealmRoles(token, client.id);

  await ensureSessionSettings(token);

  console.log(`Created (${done.length}):`);
  for (const item of done) console.log(`  + ${item}`);

  if (skipped.length > 0) {
    console.log(`\nAlready present (${skipped.length}):`);
    for (const item of skipped) console.log(`  = ${item}`);
  }

  console.log('\nDone. Next: npm run setup && npm run dev');
}

main().catch((error) => {
  console.error('\nKeycloak setup failed:\n');
  console.error(error.message);
  process.exit(1);
});
