/**
 * The privileged identity role.
 *
 * Resolving a principal means reading and provisioning the user row before
 * the application knows who the user is. The Row Level Security policies on
 * `users` are written in terms of "the current user", so they deliberately
 * block that.
 *
 * `iqz_identity` therefore carries BYPASSRLS, but is granted on only the
 * three identity tables. It is not a member of `iqz_app`, so the
 * application role cannot escalate to it with `SET ROLE`.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'iqz_identity') THEN
        CREATE ROLE iqz_identity LOGIN PASSWORD 'iqz_identity_dev' BYPASSRLS;
      END IF;
    END $$
  `);

  await knex.raw(`
    GRANT SELECT, INSERT, UPDATE, DELETE
      ON users, user_client_access, clients
      TO iqz_identity
  `);

  await knex.raw(`GRANT USAGE ON SCHEMA public TO iqz_identity`);
  await knex.raw(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO iqz_identity`);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`REVOKE ALL ON users, user_client_access, clients FROM iqz_identity`);
  await knex.raw(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM iqz_identity`);
  await knex.raw(`DROP ROLE IF EXISTS iqz_identity`);
};
