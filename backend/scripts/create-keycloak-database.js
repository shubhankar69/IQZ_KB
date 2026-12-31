/* eslint-disable no-console */
/**
 * Create the database Keycloak keeps its realm in.
 *
 * Keycloak started with `start-dev` keeps the realm in memory, and the
 * realm is gone when the process stops: everything is configured, Keycloak
 * is restarted, and the realm is empty. Pointing it at a PostgreSQL
 * database is the fix, and creating that database is what this script is
 * for.
 *
 * It is a separate database from the application's. Keycloak owns its
 * tables, the application owns its own, and neither has anything to say
 * about the other.
 *
 * Run against a PostgreSQL instance as a superuser:
 *
 *   npm run db:create-keycloak
 *
 * Idempotent: safe to run more than once.
 *
 * Connection settings, in order of precedence:
 *
 *   DB_ADMIN_URL      a full connection URL, e.g.
 *                     postgres://postgres:postgres@localhost:5432/postgres
 *   DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD
 *
 * The name of the database is KEYCLOAK_DB_NAME, and it defaults to
 * iqz_keycloak, which is the name the JDBC URL in the setup guide uses.
 *
 * Why this is a script and not a line of SQL: a machine with PostgreSQL
 * installed does not always have `psql` on the path, and `pg` is already a
 * dependency here.
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError } = require('./lib/guard');
const { connectAsSuperuser, connectionFailureHint } = require('./lib/admin-connection');

assertNotProduction('create-keycloak-database.js');

const DB_NAME = process.env.KEYCLOAK_DB_NAME || 'iqz_keycloak';

async function main() {
  const { client, whoami } = await connectAsSuperuser('db:create-keycloak');

  try {
    console.log(`Connected as a superuser (${whoami.current_user}).`);

    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);

    if (exists.rowCount === 0) {
      // CREATE DATABASE cannot run inside a transaction block, so it is
      // issued directly rather than through the helper that builds the
      // statement. The name is a fixed identifier here rather than a value
      // from a request, and it is quoted with format() on the server side
      // all the same.
      const built = await client.query(
        "SELECT format('CREATE DATABASE %I', $1::text) AS sql",
        [DB_NAME],
      );
      await client.query(built.rows[0].sql);
      console.log(`Created database "${DB_NAME}".`);
    } else {
      console.log(`Database "${DB_NAME}" already exists.`);
    }

    console.log('\nPoint Keycloak at it:');
    console.log('  KC_DB=postgres');
    console.log(`  KC_DB_URL=jdbc:postgresql://localhost:5432/${DB_NAME}`);
    console.log('  KC_DB_USERNAME=<the superuser>');
    console.log('  KC_DB_PASSWORD=<the superuser\'s password>');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('\nFailed to create the Keycloak database:\n');
  console.error(describeError(error).message);
  console.error(connectionFailureHint(error));
  process.exit(1);
});
