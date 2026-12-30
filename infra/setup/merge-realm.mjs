#!/usr/bin/env node
/**
 * Merge the IQZ KB configuration into an exported Keycloak realm.
 *
 * Usage:
 *   1. In the Keycloak admin console, open the target realm → Realm settings
 *      → Endpoints → "Realm JSON" → Save to a file, e.g. `dev-realm.json`.
 *   2. node infra/setup/merge-realm.mjs dev-realm.json > merged.json
 *   3. Back on the Realms page → realm dropdown → Import realm → `merged.json`
 *      → tick "Import realm" and submit with "overwrite existing" enabled.
 *
 * Idempotent: entries that already exist are left alone, so it is safe to
 * run repeatedly as IQZ KB's configuration evolves.
 *
 * What it adds:
 *   - client roles on `iqz-kb-web`: admin, editor, developer, viewer
 *   - groups: client-acme, client-globex
 *   - a public client `iqz-kb-web` with PKCE (S256) and an audience mapper
 *   - a client scope `iqz-kb-groups` that puts Keycloak groups into the
 *     `groups` claim of the access token
 *   - four test users
 *   - the session settings: refresh-token rotation and a bounded idle
 *     timeout
 *
 * The roles are client roles rather than realm roles on purpose: the
 * realm is shared with another application, so a realm role named
 * `admin` is not this application's to read.
 */

import { readFileSync } from 'node:fs';

const [, , inputPath] = process.argv;

if (!inputPath) {
  console.error(
    'Usage: node infra/setup/merge-realm.mjs <exported-realm.json> > merged.json',
  );
  process.exit(1);
}

const realm = JSON.parse(readFileSync(inputPath, 'utf8'));

const CHANGES = [];

// ---------------------------------------------------------------------------
// Client roles
// ---------------------------------------------------------------------------
//
// The application's roles are client roles on `iqz-kb-web`, not realm
// roles. The realm is shared with another application, so a realm role
// named `admin` is ambiguous there: it may belong to the other
// application entirely. A client role is namespaced to the client, so
// `iqz-kb-web:admin` is this application's and nobody else's.
//
// The realm's default roles are left alone as well. A realm that grants
// every new user a role named `developer` grants it to every user of the
// other application too, and this application cannot tell them apart.
const ROLES = [
  ['admin', 'Full access: manage users, clients, taxonomy, and access grants'],
  ['editor', 'Publish, curate the tag taxonomy, flag articles outdated'],
  ['developer', 'Create and publish articles, verify fixes, attach files'],
  ['viewer', 'Read and search only'],
];

// ---------------------------------------------------------------------------
// Session settings
// ---------------------------------------------------------------------------
//
// `revokeRefreshToken` with `refreshTokenMaxReuse: 0` makes the realm
// rotate the refresh token: every refresh issues a new one and revokes
// the old, so a refresh token that was copied stops working as soon as
// the real client refreshes (IQZ-012).
const SESSION_SETTINGS = {
  revokeRefreshToken: true,
  refreshTokenMaxReuse: 0,
  ssoSessionIdleTimeout: 1800,
};

for (const [key, value] of Object.entries(SESSION_SETTINGS)) {
  if (realm[key] === value) continue;

  realm[key] = value;
  CHANGES.push(`realm ${key}: ${value}`);
}

// ---------------------------------------------------------------------------
// Groups: the `client-<slug>` convention maps a group to a client
// ---------------------------------------------------------------------------
realm.groups = realm.groups ?? [];

for (const slug of ['client-acme', 'client-globex']) {
  if (realm.groups.some((group) => group.path === `/${slug}`)) continue;
  realm.groups.push({ name: slug, path: `/${slug}` });
  CHANGES.push(`group: ${slug}`);
}

// ---------------------------------------------------------------------------
// Client scope: exposes groups in the `groups` claim
// ---------------------------------------------------------------------------
realm.clientScopes = realm.clientScopes ?? [];

if (!realm.clientScopes.some((scope) => scope.name === 'iqz-kb-groups')) {
  realm.clientScopes.push({
    name: 'iqz-kb-groups',
    description: 'Exposes Keycloak groups so the API can map them to client access grants',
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
  CHANGES.push('client scope: iqz-kb-groups');
}

realm.defaultDefaultClientScopes = realm.defaultDefaultClientScopes ?? [];
if (!realm.defaultDefaultClientScopes.includes('iqz-kb-groups')) {
  realm.defaultDefaultClientScopes.push('iqz-kb-groups');
}

// ---------------------------------------------------------------------------
// The public client the SPA authenticates with
// ---------------------------------------------------------------------------
realm.clients = realm.clients ?? [];

const kbClient = realm.clients.find((client) => client.clientId === 'iqz-kb-web');

if (!kbClient) {
  realm.clients.push({
    clientId: 'iqz-kb-web',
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
    redirectUris: ['http://localhost:5173/login', 'http://localhost:5173/*'],
    webOrigins: ['http://localhost:5173'],
    attributes: {
      'pkce.code.challenge.method': 'S256',
      'post.logout.redirect.uris': 'http://localhost:5173/*',
    },
    defaultClientScopes: [
      'web-origins',
      'acr',
      'profile',
      'roles',
      'email',
      'iqz-kb-groups',
    ],
    protocolMappers: [
      {
        name: 'audience',
        protocol: 'openid-connect',
        protocolMapper: 'oidc-audience-mapper',
        consentRequired: false,
        config: {
          'included.client.audience': 'iqz-kb-web',
          'id.token.claim': 'false',
          'access.token.claim': 'true',
        },
      },
    ],
  });
  CHANGES.push('client: iqz-kb-web (public, PKCE S256, audience mapper)');
}

/**
 * The application's four roles, on the client.
 *
 * They are added to a client that already exists as well, because the
 * merge is idempotent and the shared realm may already have the client
 * without its roles.
 */
const kbClientWithRoles = realm.clients.find((client) => client.clientId === 'iqz-kb-web');
kbClientWithRoles.roles = kbClientWithRoles.roles ?? [];

for (const [name, description] of ROLES) {
  if (kbClientWithRoles.roles.some((role) => role.name === name)) continue;
  kbClientWithRoles.roles.push({ name, description });
  CHANGES.push(`client role: iqz-kb-web:${name}`);
}

/**
 * No default client roles.
 *
 * A new user is a `viewer` until somebody says otherwise, and the
 * console says so. The alternative is a realm in which every account
 * that anybody creates for any reason can write to the knowledge base.
 */
kbClientWithRoles.defaultClientRoles = kbClientWithRoles.defaultClientRoles ?? [];

// ---------------------------------------------------------------------------
// Test users
// ---------------------------------------------------------------------------
realm.users = realm.users ?? [];

const USERS = [
  {
    username: 'admin@iqz.test',
    firstName: 'IQZ',
    lastName: 'Admin',
    password: 'adminpass123',
    clientRoles: ['admin'],
    groups: ['/client-acme', '/client-globex'],
  },
  {
    username: 'editor@iqz.test',
    firstName: 'IQZ',
    lastName: 'Editor',
    password: 'editorpass123',
    clientRoles: ['editor'],
    groups: ['/client-acme'],
  },
  {
    username: 'dev@iqz.test',
    firstName: 'Dev',
    lastName: 'User',
    password: 'dev123',
    clientRoles: ['developer'],
    groups: ['/client-acme'],
  },
  {
    username: 'viewer@iqz.test',
    firstName: 'Read',
    lastName: 'Only',
    password: 'viewerpass123',
    clientRoles: ['viewer'],
    groups: ['/client-acme'],
  },
];

for (const user of USERS) {
  if (realm.users.some((existing) => existing.username === user.username)) continue;

  realm.users.push({
    username: user.username,
    email: user.username,
    emailVerified: true,
    firstName: user.firstName,
    lastName: user.lastName,
    enabled: true,
    credentials: [
      { type: 'password', value: user.password, temporary: false },
    ],
    clientRoles: { 'iqz-kb-web': user.clientRoles },
    groups: user.groups,
  });

  CHANGES.push(`user: ${user.username} (${user.clientRoles.join(', ')})`);
}

// ---------------------------------------------------------------------------
console.error(
  CHANGES.length > 0
    ? `Merged ${CHANGES.length} change(s) into "${realm.realm}":\n  - ${CHANGES.join('\n  - ')}`
    : `Nothing to merge: "${realm.realm}" already has the IQZ KB configuration.`,
);

process.stdout.write(JSON.stringify(realm, null, 2));
