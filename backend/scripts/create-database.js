/* eslint-disable no-console */
/**
 * Create the IQZ KB database and its roles.
 *
 * Run against a PostgreSQL instance as a superuser:
 *
 *   npm run db:create
 *
 * Idempotent: safe to run more than once.
 *
 * Connection settings, in order of precedence:
 *
 *   DB_ADMIN_URL      a full connection URL, e.g.
 *                     postgres://postgres:postgres@localhost:5432/postgres
 *   DB_HOST/DB_PORT/DB_USERNAME/DB_PASSWORD/DB_NAME
 *
 * The defaults match a local PostgreSQL with the standard superuser.
 *
 * Why the roles are created here rather than by the migrations: the
 * migrations need the database to exist before they can run, and they need
 * superuser rights to create the roles. So the bootstrap has to happen
 * first, and this script is that bootstrap.
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError } = require('./lib/guard');
const { connectAsSuperuser, connectionFailureHint, adminConnectionParts } = require('./lib/admin-connection');

assertNotProduction('create-database.js');

const DB_NAME = process.env.DB_NAME || 'iqz_kb';

const APP_ROLE = process.env.DB_APP_ROLE || 'iqz_app';
const APP_ROLE_PASSWORD = process.env.DB_APP_ROLE_PASSWORD || 'iqz_app_dev';
const IDENTITY_ROLE = process.env.DB_IDENTITY_ROLE || 'iqz_identity';
const IDENTITY_ROLE_PASSWORD = process.env.DB_IDENTITY_ROLE_PASSWORD || 'iqz_identity_dev';

/**
 * A statement that names an identifier and a password, built safely.
 *
 * `CREATE ROLE` and `CREATE DATABASE` are utility statements, so they
 * cannot take a bound parameter for the name or the password. The
 * statement text is therefore built by the server with `format()`, which
 * quotes an identifier with `%I` and a literal with `%L`, and the values
 * reach it as bound parameters of the query that calls `format()`.
 *
 * The difference from building the string in JavaScript is that a
 * password containing a quote is quoted correctly rather than ending the
 * literal, and a role name containing a double quote is quoted correctly
 * rather than ending the identifier.
 */
async function buildStatement(client, template, ...values) {
  const built = await client.query(`SELECT format($1, ${values
    .map((_, index) => `$${index + 2}::text`)
    .join(', ')}) AS sql`, [template, ...values]);

  return built.rows[0].sql;
}

/**
 * Create a role if it is not already there.
 *
 * The application role owns nothing and is not a superuser, and it is
 * granted on the tables and nothing else. The identity role is granted on
 * the identity tables only, because resolving a principal means reading
 * and provisioning the user row before the app knows who the user is. It
 * is not a member of the application role, so the app cannot escalate to
 * it.
 *
 * Neither role carries `BYPASSRLS`. There is no Row Level Security to
 * bypass (migration 002), and the attribute would be a footgun: the
 * next table somebody switches it on would be switched off for that role
 * without anybody asking.
 */
async function ensureRole(client, name, password) {
  const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name]);
  if (exists.rowCount > 0) return false;

  const statement = await buildStatement(client, `CREATE ROLE %I LOGIN PASSWORD %L`, name, password);

  await client.query(statement);

  return true;
}

async function main() {
  const { client } = await connectAsSuperuser('db:create');

  try {
    console.log('Connected as a superuser.');

    // ---- Database ------------------------------------------------------
    // CREATE DATABASE cannot run inside a transaction block, so it is
    // issued directly and the "already exists" case is handled.
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
    const created = exists.rowCount === 0;

    // ---- Roles ---------------------------------------------------------
    // The roles the migrations grant to. They are created with the
    // database and not with the cluster, because the last migration
    // drops them again: a database that was built from the migrations
    // has no `iqz_app` and no `iqz_identity` left, and recreating them
    // here would put back two login-capable roles that nobody wants.
    //
    // They have to exist while the migrations run, because the earlier
    // ones grant to them. A database that exists but was never migrated
    // needs them created by hand.
    if (created) {
      const appCreated = await ensureRole(client, APP_ROLE, APP_ROLE_PASSWORD);
      const identityCreated = await ensureRole(client, IDENTITY_ROLE, IDENTITY_ROLE_PASSWORD);

      console.log(
        `Roles ready: ${APP_ROLE}${appCreated ? ' (created)' : ''}, ` +
          `${IDENTITY_ROLE}${identityCreated ? ' (created)' : ''}`,
      );
    }

    if (created) {
      await client.query(await buildStatement(client, 'CREATE DATABASE %I', DB_NAME));
      console.log(`Created database "${DB_NAME}".`);
    } else {
      console.log(`Database "${DB_NAME}" already exists.`);
    }

    // ---- Grants --------------------------------------------------------
    // Table-level grants are applied by the migrations, which run against
    // this database. Schema-level USAGE is granted there too, because the
    // `public` schema is per-database.
    //
    // The CONNECT grant on the database is the only one that has to
    // happen here, and it goes to the roles the migrations grant to,
    // which exist only on a database that was just created.
    if (created) {
      for (const role of [APP_ROLE, IDENTITY_ROLE]) {
        await client.query(
          await buildStatement(client, 'GRANT CONNECT ON DATABASE %I TO %I', DB_NAME, role),
        );
      }

      console.log(`Granted CONNECT on "${DB_NAME}".`);
    }

    /**
     * The environment file, with the values this machine actually uses.
     *
     * The superuser's password is left out, because a script that prints a
     * password puts it in a terminal scrollback, a log, and a screenshot.
     * Everything else is here, because it is the same on every machine and
     * getting it wrong is how a setup ends up pointing the application at
     * the wrong database.
     */
    const parts = adminConnectionParts();

    console.log('\nPut these in backend/.env:');
    console.log('');
    console.log(
      `  DATABASE_URL=postgres://${parts.username}:<the superuser's password>@${parts.host}:${parts.port}/${DB_NAME}`,
    );
    console.log(
      `  DATABASE_MIGRATION_URL=postgres://${parts.username}:<the superuser's password>@${parts.host}:${parts.port}/${DB_NAME}`,
    );
    console.log('\nThe application runs on the superuser, and so do the');
    console.log('migrations: the read rules are in the application, and the');
    console.log('database is there to hold the rows.');

    console.log('\nDone. Next:');
    console.log('  npm run db:migrate');
    console.log('  npm run db:seed');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('\nFailed to create the database:\n');
  console.error(describeError(error).message);
  console.error(connectionFailureHint(error));

  process.exit(1);
});
