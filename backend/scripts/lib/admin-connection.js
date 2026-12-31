/* eslint-disable no-console */
/**
 * The connection to the PostgreSQL superuser.
 *
 * Some of the setup work needs rights the application role does not have:
 * creating the database, creating the roles, creating the extensions, and
 * making a database for Keycloak. That work is done as a superuser, and
 * the connection to it is the same in every script that does it, so it is
 * written down once here.
 *
 * The scripts that need it do not take `psql` as a prerequisite. A machine
 * with PostgreSQL installed does not always have the command line client on
 * the path, and `pg` is already a dependency of this application, so the
 * scripts talk to the server themselves.
 */

const { Client } = require('pg');

/**
 * The connection string for the superuser.
 *
 * `DB_ADMIN_URL` is the whole answer when it is given. Otherwise it is
 * built from the parts, which is what a machine whose superuser is not
 * `postgres` needs.
 */
function adminConnectionString(env = process.env) {
  if (env.DB_ADMIN_URL) return env.DB_ADMIN_URL;

  const user = encodeURIComponent(env.DB_USERNAME || 'postgres');
  const password = encodeURIComponent(env.DB_PASSWORD || 'postgres');
  const host = env.DB_HOST || 'localhost';
  const port = env.DB_PORT || 5432;

  return `postgres://${user}:${password}@${host}:${port}/postgres`;
}

/**
 * The parts of the superuser connection, without the password.
 *
 * A machine has its own superuser, on its own host, with its own password:
 * the name `postgres` and the password `postgres` are the defaults and
 * nothing more. The scripts that print what to put in the environment file
 * need the host, the port and the name, and they must not print the
 * password, so the parts are read back out of the connection string.
 */
function adminConnectionParts(env = process.env) {
  let url;
  try {
    url = new URL(adminConnectionString(env));
  } catch {
    return { host: 'localhost', port: '5432', username: 'postgres' };
  }

  return {
    host: url.hostname || 'localhost',
    port: url.port || '5432',
    username: decodeURIComponent(url.username || 'postgres'),
  };
}

/**
 * Connect as the superuser, or say why it cannot.
 *
 * The check is the server's own: `usesuper` says whether the role this
 * connection is made as may create databases, roles and extensions. A
 * connection that is not a superuser is refused here rather than half way
 * through the work.
 */
async function connectAsSuperuser(scriptName) {
  const client = new Client({ connectionString: adminConnectionString() });

  await client.connect();

  const whoami = await client.query(
    'SELECT current_user, usesuper FROM pg_user WHERE usename = current_user',
  );
  const [me] = whoami.rows;

  if (!me?.usesuper) {
    await client.end();

    console.error(
      '\nThe connection role is not a superuser.\n' +
        'Creating the database and the application roles needs superuser rights.\n' +
        'Re-run with a superuser, e.g.:\n\n' +
        '  DB_ADMIN_URL=postgres://<user>:<password>@localhost:5432/postgres npm run ' +
        scriptName +
        '\n',
    );
    process.exit(1);
  }

  return { client, whoami: me };
}

/**
 * What to say when the connection failed.
 *
 * The three failures here are the three that happen: the server is not
 * running, the password is wrong, and the role may not do what is being
 * asked of it. Each one has a fix that is not in the error message the
 * server sends.
 */
function connectionFailureHint(error) {
  if (error.code === 'ECONNREFUSED') {
    return '\nIs PostgreSQL running on the host and port in DB_ADMIN_URL?';
  }
  if (error.code === '28P01') {
    return '\nAuthentication failed. Check the username and password.';
  }
  if (error.code === '42501') {
    return '\nPermission denied. The connection role needs superuser rights.';
  }
  return '';
}

module.exports = {
  adminConnectionString,
  adminConnectionParts,
  connectAsSuperuser,
  connectionFailureHint,
};
