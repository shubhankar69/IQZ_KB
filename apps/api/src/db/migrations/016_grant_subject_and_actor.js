/**
 * The grant's subject and the grant's actor.
 *
 * `user_client_access` is the one table where "who made this row" and "who
 * this row is about" are different people. The row says *user X has access
 * to client Y* (X is the subject) and the administrator who granted it is
 * the actor.
 *
 * Migration 015 renamed the table's `user_id` to `created_by`, which put
 * the subject in the actor's column. On every other table the two are
 * the same person, so the convention held; here it did not, and the
 * column said the holder of a grant had granted it.
 *
 * So the subject goes back to being `user_id`, and `created_by` is
 * added for the administrator who granted it. The grants that came from
 * a Keycloak group were created by the reconciliation rather than by a
 * person, so their actor is left unknown.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    ALTER TABLE user_client_access RENAME COLUMN created_by TO user_id
  `);

  await knex.raw(`
    ALTER TABLE user_client_access
      ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id) ON DELETE SET NULL
  `);

  /**
   * The actor of an existing grant is not known: the grants predate the
   * column, and the person who granted them is in the audit log rather than
   * on the row. The updater is not known either, for the same reason: the
   * grant was created by the reconciliation, not written by its subject.
   */
  await knex.raw(`
    UPDATE user_client_access
       SET updated_by = NULL
     WHERE updated_by = created_by
  `);

  /**
   * The clients a user has been granted.
   *
   * A revoked grant is a soft delete, so a revoked grant is still a row,
   * and it must not grant anything.
   */
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_granted_client_ids() RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT COALESCE(array_agg(client_id), '{}'::uuid[])
      FROM user_client_access
      WHERE user_id = app_current_user_id()
        AND deleted_at IS NULL
    $$
  `);

  await knex.raw(`DROP POLICY IF EXISTS client_access_select ON user_client_access`);
  await knex.raw(`
    CREATE POLICY client_access_select ON user_client_access FOR SELECT
      USING (
        deleted_at IS NULL
        AND (user_id = app_current_user_id() OR app_is_admin())
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS client_access_admin_write ON user_client_access`);
  await knex.raw(`
    CREATE POLICY client_access_admin_write ON user_client_access FOR ALL
      USING (
        app_is_admin()
        AND (deleted_at IS NULL OR deleted_by = app_current_user_id())
      )
      WITH CHECK (
        app_is_admin()
        AND (deleted_at IS NULL OR deleted_by = app_current_user_id())
      )
  `);
};

exports.down = async function down(knex) {
  await knex.raw(`
    ALTER TABLE user_client_access DROP COLUMN IF EXISTS created_by
  `);

  await knex.raw(`
    ALTER TABLE user_client_access RENAME COLUMN user_id TO created_by
  `);

  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_granted_client_ids() RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT COALESCE(array_agg(client_id), '{}'::uuid[])
      FROM user_client_access
      WHERE created_by = app_current_user_id()
        AND deleted_at IS NULL
    $$
  `);
};
