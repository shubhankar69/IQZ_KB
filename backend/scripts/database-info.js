/* eslint-disable no-console */
/**
 * What the PostgreSQL instance looks like.
 *
 * The setup needs three facts about the server: what version it is, whether
 * the connection can reach it, and whether the roles the application expects
 * are there. All three are asked of the server directly, rather than of
 * `psql`, because a machine with PostgreSQL installed does not always have
 * the command line client on the path.
 *
 * Run against a PostgreSQL instance:
 *
 *   npm run db:info
 *
 * It reads and prints a summary. It writes nothing.
 *
 * Connection settings, in order of precedence:
 *
 *   DB_ADMIN_URL      a full connection URL, e.g.
 *                     postgres://postgres:postgres@localhost:5432/postgres
 *   DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError } = require('./lib/guard');
const { adminConnectionString, connectionFailureHint } = require('./lib/admin-connection');

assertNotProduction('database-info.js');

const { Client } = require('pg');

/**
 * The roles the application needs, and why each one is there.
 *
 * The list is a reminder rather than a check: `iqz_admin` is only there
 * when the Docker stack made the database, and a machine with its own
 * PostgreSQL has the migrations running as `postgres` instead.
 */
const EXPECTED_ROLES = [
  ['iqz_app', 'the application at runtime'],
  ['iqz_identity', 'the privileged identity connection'],
];

async function main() {
  const client = new Client({ connectionString: adminConnectionString() });

  await client.connect();

  try {
    const [version] = (await client.query('SHOW server_version')).rows;
    const [settings] = (
      await client.query(
        "SELECT current_database() AS database, current_user AS role, " +
          "current_setting('TimeZone') AS timezone",
      )
    ).rows;

    console.log(`PostgreSQL ${version.server_version}`);
    console.log(`Connected as "${settings.role}" to "${settings.database}".`);
    console.log(
      `Server default time zone: ${settings.timezone} ` +
        '(the application sets its own sessions to UTC, so this is not a problem)',
    );

    const databases = await client.query(
      'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname',
    );
    console.log(`\nDatabases: ${databases.rows.map((row) => row.datname).join(', ')}`);

    console.log('\nRoles the application expects:');
    for (const [role, purpose] of EXPECTED_ROLES) {
      const found = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
      console.log(
        `  ${found.rowCount > 0 ? 'present' : 'MISSING'}  ${role} (${purpose})`,
      );
    }

    const appRole = await client.query(
      "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'iqz_app'",
    );
    if (appRole.rowCount > 0) {
      const [role] = appRole.rows;
      if (role.rolsuper) {
        console.log(
          '\nWARNING: iqz_app is a superuser. Every Row Level Security policy ' +
            'would be bypassed. It must own nothing and be not a superuser.',
        );
      }
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('\nCould not read the database:\n');
  console.error(describeError(error).message);
  console.error(connectionFailureHint(error));
  process.exit(1);
});
