/* eslint-disable no-console */
/**
 * Verify the error bodies against the running API.
 *
 * The specification says what an error looks like. This asks the API
 * what an error looks like, and prints both, so that the two can be
 * compared.
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction } = require('./lib/guard');

assertNotProduction('verify-errors.js');

const KEYCLOAK = process.env.KEYCLOAK_BASE_URL || 'http://localhost:8080';
const REALM = process.env.KEYCLOAK_REALM || 'dev-realm';
const CLIENT_ID = 'iqz-kb-web';
const API = process.env.API_URL || 'http://localhost:3000';
const ADMIN_USERNAME = process.env.KEYCLOAK_ADMIN_USERNAME;
const ADMIN_PASSWORD = process.env.KEYCLOAK_ADMIN_PASSWORD;

async function adminFetch(token, method, path_, body) {
  const response = await fetch(`${KEYCLOAK}/admin/realms/${REALM}${path_}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!response.ok) throw new Error(`${method} ${path_} → ${response.status}`);

  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function adminToken() {
  const response = await fetch(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: ADMIN_USERNAME,
      password: ADMIN_PASSWORD,
    }),
  });

  const json = await response.json();
  if (!json.access_token) throw new Error(`Admin login failed: ${json.error_description}`);
  return json.access_token;
}

async function userToken(username, password) {
  const response = await fetch(`${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: CLIENT_ID,
      username,
      password,
    }),
  });

  const body = await response.json();
  if (!body.access_token) throw new Error(`No token: ${JSON.stringify(body)}`);
  return body.access_token;
}

async function apiCall(token, method, path_, body) {
  const response = await fetch(`${API}${path_}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }

  return { status: response.status, body: parsed };
}

(async () => {
  // The realm's own admin token, to flip the direct grant on.
  const admin = await adminToken();

  const clients = await adminFetch(admin, 'GET', '/clients');
  const client = clients.find((c) => c.clientId === CLIENT_ID);
  await adminFetch(admin, 'PUT', `/clients/${client.id}`, {
    ...client,
    directAccessGrantsEnabled: true,
  });

  try {
    const developer = await userToken('dev@iqz.test', 'dev123');
    

    const cases = [
      ['no token', null, 'GET', '/api/articles'],
      ['bad token', 'not-a-token', 'GET', '/api/articles'],
      ['validation failure', developer, 'POST', '/api/articles', { title: 123, classification: 'nonsense' }],
      ['unknown article', developer, 'GET', '/api/articles/does-not-exist-at-all'],
      ['wrong role', developer, 'GET', '/api/admin/users'],
      ['bad uuid in the path', developer, 'GET', '/api/articles/not-a-uuid'],
      ['repeated query parameter', developer, 'GET', '/api/articles?limit=1&limit=2'],
      ['bad filter', developer, 'GET', '/api/articles?clientId=not-a-uuid'],
      ['bad status filter', developer, 'GET', '/api/articles?status=nonsense'],
    ];

    for (const [label, token, method, path_, body] of cases) {
      const result = await apiCall(token, method, path_, body);
      console.log(`${label}`);
      console.log(`  ${method} ${path_} → ${result.status}`);
      console.log(`  ${JSON.stringify(result.body).slice(0, 400)}`);
      console.log('');
    }
  } finally {
    await adminFetch(admin, 'PUT', `/clients/${client.id}`, {
      ...client,
      directAccessGrantsEnabled: false,
    });
    console.log('direct access grants disabled again');
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
