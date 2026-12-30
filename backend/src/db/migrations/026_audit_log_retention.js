/**
 * The audit log has a retention window.
 *
 * The audit log is the record of what an administrator did, so it is
 * kept for years rather than days. It is also a table that only ever
 * grows, and a table that grows without bound is a table nobody reads
 * and a liability nobody asked for.
 *
 * The window is a configuration value rather than a constant, because
 * how long an audit log has to be kept is a question about the
 * obligations the system serves and not about the system. The default
 * is three years.
 *
 * The removal is `SECURITY DEFINER`, because the application role may
 * not delete a row of `audit_log`: that is the whole point of the
 * append-only trigger. The function is the one thing that may take the
 * rows away, and it takes only the ones that are older than the window.
 *
 * The rows are deleted rather than archived. Archiving them would be
 * better, and it is a decision about where the archive lives and who
 * may read it, which is a deployment question rather than a schema one.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_purge_audit_log(retention_days integer)
    RETURNS bigint
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
      cutoff timestamptz := now() - make_interval(days => retention_days);
      removed bigint := 0;
    BEGIN
      IF retention_days IS NULL OR retention_days < 1 THEN
        RAISE EXCEPTION 'retention_days must be at least one day';
      END IF;

      DELETE FROM audit_log WHERE created_at < cutoff;

      GET DIAGNOSTICS removed = ROW_COUNT;

      RETURN removed;
    END
    $$
  `);

  await knex.raw(`REVOKE ALL ON FUNCTION app_purge_audit_log(integer) FROM PUBLIC`);
  await knex.raw(`GRANT EXECUTE ON FUNCTION app_purge_audit_log(integer) TO iqz_app`);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`REVOKE ALL ON FUNCTION app_purge_audit_log(integer) FROM iqz_app`);
  await knex.raw(`DROP FUNCTION IF EXISTS app_purge_audit_log(integer)`);
};
