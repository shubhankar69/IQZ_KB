/**
 * The admin console needs to change a user's role.
 *
 * Roles normally originate in Keycloak and arrive in the token: the auth
 * service re-asserts the token's role on every request, so a role written
 * straight into `users.role` would be overwritten within a minute and the
 * change would appear to do nothing.
 *
 * Two columns break that loop without moving where the default comes from:
 *
 *   identity_role  what the identity provider asserted. Written by the auth
 *                  service on every resolve, and never touched by anyone
 *                  else.
 *   role_override  a role pinned by an administrator. Null for everyone, in
 *                  which case the token wins.
 *
 * `users.role` stays the effective role (the one the Row Level Security
 * helper functions read) and is `role_override ?? identity_role`.
 *
 * The alternative (making the database the source of truth for roles) would
 * mean the API holds authority the identity provider no longer reflects, and
 * a revoked Keycloak role would keep working. The override is deliberately an
 * override: visible, reversible, and the exception rather than the rule.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`ALTER TABLE users ADD COLUMN IF NOT EXISTS identity_role text`);
  await knex.raw(`ALTER TABLE users ADD COLUMN IF NOT EXISTS role_override text`);

  // Everything that exists so far was provisioned from a token, so the
  // identity role is the role it already had.
  await knex.raw(`UPDATE users SET identity_role = role WHERE identity_role IS NULL`);

  await knex.raw(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'users_role_override_check'
      ) THEN
        ALTER TABLE users ADD CONSTRAINT users_role_override_check
          CHECK (
            role_override IS NULL
            OR role_override IN ('admin', 'editor', 'developer', 'viewer')
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'users_identity_role_check'
      ) THEN
        ALTER TABLE users ADD CONSTRAINT users_identity_role_check
          CHECK (
            identity_role IS NULL
            OR identity_role IN ('admin', 'editor', 'developer', 'viewer')
          );
      END IF;
    END $$
  `);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_override_check`);
  await knex.raw(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_identity_role_check`);
  await knex.raw(`ALTER TABLE users DROP COLUMN IF EXISTS role_override`);
  await knex.raw(`ALTER TABLE users DROP COLUMN IF EXISTS identity_role`);
};
