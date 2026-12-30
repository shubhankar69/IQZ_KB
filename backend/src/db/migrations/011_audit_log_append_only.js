/**
 * The audit log is append-only.
 *
 * The application only ever inserts into `audit_log` and reads it back
 * through the admin console. Nothing updates a row and nothing deletes one.
 * That is the whole point of an audit log: an audit log that can be edited
 * is not evidence of anything.
 *
 * But "the code does not do it" is not the same as "it cannot be done". The
 * application role held UPDATE and DELETE on the table, and `audit_log` has
 * no Row Level Security: the RLS policies cover the other fifteen tables, but
 * the audit log deliberately has none, because the rule that governs it is
 * "written as the administrator, not as the acting user" and that is a
 * property of the write path rather than of the rows. So an UPDATE or a
 * DELETE issued against `audit_log` as the application role succeeded, and
 * returned success having changed the evidence.
 *
 * Two things close it:
 *
 *   - the grants are revoked, so the operations are refused by the
 *     database before anything runs;
 *   - a trigger refuses them as well, so the rule survives a future
 *     `GRANT ALL ON ALL TABLES`: the kind of broad grant that migration
 *     003 applies to every table it does not know about yet.
 *
 * The trigger is what makes the guarantee structural. Revoking the grant
 * alone would leave a table that a later blanket grant could reopen.
 *
 * The trigger does not apply to the migration role. That role owns the
 * schema, and a few things legitimately need to remove rows: the perf seed
 * clears the audit entries of the users it generated, and a migration that
 * reshapes the table needs to write to it. The application role (the only one
 * the running service uses) is the one that must not be able to.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION audit_log_is_append_only()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      -- The migration role owns the schema and is allowed to reshape it.
      IF current_user IN ('iqz_admin', 'postgres') THEN
        RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
      END IF;

      RAISE EXCEPTION
        'audit_log is append-only: % on it is not permitted', TG_OP
        USING ERRCODE = 'restrict_violation';
    END;
    $$;
  `);

  await knex.raw(`
    DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
    CREATE TRIGGER audit_log_append_only
      BEFORE UPDATE OR DELETE ON audit_log
      FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
  `);

  /**
   * The grants go too. The trigger is the guarantee; this is what makes the
   * common case fail cleanly with a permission error rather than a trigger
   * exception.
   */
  await knex.raw(`REVOKE UPDATE, DELETE ON audit_log FROM iqz_app`);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log`);
  await knex.raw(`DROP FUNCTION IF EXISTS audit_log_is_append_only()`);
  await knex.raw(`GRANT UPDATE, DELETE ON audit_log TO iqz_app`);
};
