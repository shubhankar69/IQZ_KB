/* eslint-disable no-console */
/**
 * Set the PostgreSQL superuser's password to a known value.
 *
 * The Windows installer asks for the superuser's password, and it is
 * usually forgotten by the time the setup needs it. This changes it, so
 * that the connection string in the environment file can be written from
 * the documentation rather than from memory.
 *
 * It changes the password of the role this script connects as, which is
 * the superuser the connection is made with. It does not touch any other
 * role.
 *
 * Run with the OLD password and the NEW one:
 *
 *   DB_ADMIN_URL=postgres://postgres:<old>@localhost:5432/postgres `
 *     DB_SUPERUSER_PASSWORD=<new> npm run db:set-superuser-password
 *
 * The new password is read from the environment rather than from an
 * argument, so it does not end up in the shell history, and it is never
 * printed.
 *
 * Why this is a script and not a line of SQL: a machine with PostgreSQL
 * installed does not always have the command line client on the path, and
 * quoting a password through a shell is a good way to get it wrong.
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError } = require('./lib/guard');
const { connectAsSuperuser, connectionFailureHint } = require('./lib/admin-connection');

assertNotProduction('set-superuser-password.js');

const NEW_PASSWORD = process.env.DB_SUPERUSER_PASSWORD;

async function main() {
  if (!NEW_PASSWORD) {
    console.error(
      '\nDB_SUPERUSER_PASSWORD is not set.\n' +
        'It is the new password, and it is read from the environment so that it ' +
        'does not end up in the shell history:\n\n' +
        '  DB_ADMIN_URL=postgres://postgres:<old>@localhost:5432/postgres `\n' +
        '    DB_SUPERUSER_PASSWORD=<new> npm run db:set-superuser-password\n',
    );
    process.exit(1);
  }

  const { client, whoami } = await connectAsSuperuser('db:set-superuser-password');

  try {
    // ALTER USER cannot take a bound parameter for the password, so the
    // statement is built by the server with format(), which quotes the
    // identifier and the literal.
    const built = await client.query(
      "SELECT format('ALTER USER %I WITH PASSWORD %L', $1::text, $2::text) AS sql",
      [whoami.current_user, NEW_PASSWORD],
    );

    await client.query(built.rows[0].sql);

    console.log(`The password of "${whoami.current_user}" has been changed.`);
    console.log('Use it in DATABASE_MIGRATION_URL, and in DB_ADMIN_URL for the scripts.');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('\nFailed to set the password:\n');
  console.error(describeError(error).message);
  console.error(connectionFailureHint(error));
  process.exit(1);
});
