#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * List the users in the Keycloak realm, with their IQZ KB client role and
 * their client-access groups.
 *
 * The master realm's administrator. Read from `.env` when it is set there;
 * otherwise pass them in:
 *
 *   KEYCLOAK_ADMIN_USERNAME=… KEYCLOAK_ADMIN_PASSWORD=… npm run users
 *
 * By default the output is a summary: how many users there are, how many
 * are disabled, and how many hold each role. That is enough to answer the
 * question the script is usually run to answer, and it is a summary of the
 * realm rather than a copy of it.
 *
 * `--detail` prints one line per user, with the username, the role and the
 * groups. The username is an email address and a group path routinely
 * names a department, so that output is personal data: it is asked for
 * explicitly, it is never the default, and it is refused against a
 * production realm.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import guard from './lib/guard.js';

const { assertNotProduction, describeError } = guard;

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../../.env') });

assertNotProduction('list-users.mjs');

const DETAIL = process.argv.includes('--detail');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = process.env.VITE_KEYCLOAK_CLIENT_ID || 'iqz-kb-web';

async function adminToken() {
  const body = new URLSearchParams({
    grant_type: 'password',
    client_id: 'admin-cli',
    username: process.env.KEYCLOAK_ADMIN_USERNAME,
    password: process.env.KEYCLOAK_ADMIN_PASSWORD,
  });

  const response = await fetch(
    `${KEYCLOAK}/realms/master/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    },
  );

  const json = await response.json();

  if (!json.access_token) {
    throw new Error(
      `Admin login failed: ${json.error_description || json.error}. ` +
        'Set KEYCLOAK_ADMIN_USERNAME and KEYCLOAK_ADMIN_PASSWORD.',
    );
  }

  return json.access_token;
}

async function get(token, path) {
  const response = await fetch(`${KEYCLOAK}/admin/realms/${REALM}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) return [];

  return response.json();
}

async function main() {
  const token = await adminToken();

  const clients = await get(token, '/clients');
  const app = clients.find((c) => c.clientId === CLIENT_ID);

  if (!app) {
    throw new Error(`The client "${CLIENT_ID}" does not exist in "${REALM}".`);
  }

  const users = await get(token, '/users');

  console.log(`\nUsers in realm "${REALM}"\n`);

  const byRole = new Map();
  let disabled = 0;
  let withGroups = 0;

  for (const user of users) {
    const roles = await get(token, `/users/${user.id}/role-mappings/clients/${app.id}`);
    const groups = await get(token, `/users/${user.id}/groups`);

    if (!user.enabled) disabled += 1;
    if (groups.length > 0) withGroups += 1;

    const roleNames = roles.map((r) => r.name);
    for (const name of roleNames.length > 0 ? roleNames : ['(none)']) {
      byRole.set(name, (byRole.get(name) ?? 0) + 1);
    }

    if (DETAIL) {
      console.log(`  ${user.username}${user.enabled ? '' : '  (disabled)'}`);
      console.log(`    IQZ KB role : ${roleNames.join(', ') || '(none)'}`);
      console.log(`    groups      : ${groups.map((g) => g.path).join(', ') || '(none)'}`);
      console.log('');
    }
  }

  console.log(`  ${users.length} user(s), ${disabled} disabled, ${withGroups} in at least one group`);
  console.log('  by IQZ KB role:');
  for (const [role, count] of [...byRole].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${role}: ${count}`);
  }

  if (!DETAIL) {
    console.log('\n  Pass --detail for one line per user. That output carries email');
    console.log('  addresses and group paths, so it is never the default.');
  }
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
