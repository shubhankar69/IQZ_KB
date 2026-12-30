/**
 * The performance seed may take its own audit rows away.
 *
 * The performance seed creates users and articles and then removes
 * them, and the audit rows that refer to them have to go with them: the
 * rows refer to the users by a foreign key, so the users cannot be
 * removed while the rows are there.
 *
 * The seed used to remove them with a plain `DELETE FROM audit_log`,
 * over the migration connection. That connection is the superuser, and
 * the superuser is exactly the role the append-only trigger lets
 * through, so the seed was removing the audit trail of its own removals
 * by the back door. The trigger exists to stop an accident, and an
 * accident that walks through it deliberately is not stopped by it.
 *
 * So the removal is a function now, and the function is the only way
 * out of the table for anything but the retention sweep. It takes a
 * prefix rather than a list of ids, because that is what the seed
 * knows, and it returns how many rows it took so that the seed can say
 * so in its output. A removal that is on the record is a removal that
 * somebody can find afterwards.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_purge_audit_log_for_subject_prefix(subject_prefix text)
    RETURNS bigint
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
      removed bigint := 0;
    BEGIN
      IF subject_prefix IS NULL OR subject_prefix = '' THEN
        RAISE EXCEPTION 'subject_prefix must not be empty';
      END IF;

      DELETE FROM audit_log
       WHERE actor_id IN (
         SELECT id FROM users WHERE keycloak_sub LIKE subject_prefix || '%'
       );

      GET DIAGNOSTICS removed = ROW_COUNT;

      RETURN removed;
    END
    $$
  `);

  await knex.raw(
    `REVOKE ALL ON FUNCTION app_purge_audit_log_for_subject_prefix(text) FROM PUBLIC`,
  );
  await knex.raw(
    `GRANT EXECUTE ON FUNCTION app_purge_audit_log_for_subject_prefix(text) TO iqz_app`,
  );
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(
    `REVOKE ALL ON FUNCTION app_purge_audit_log_for_subject_prefix(text) FROM iqz_app`,
  );
  await knex.raw(`DROP FUNCTION IF EXISTS app_purge_audit_log_for_subject_prefix(text)`);
};
