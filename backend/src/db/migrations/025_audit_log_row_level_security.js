/**
 * The audit log is behind Row Level Security.
 *
 * The audit log is the record of what an administrator did, and until
 * now the only thing that kept it away from everybody else was the
 * `@Roles('admin')` on the controller that reads it. The database did
 * not care: `audit_log` was deliberately left out of the protected
 * tables, because the rule that governs it is "written as the
 * administrator, not as the acting user", and that is a property of the
 * write path rather than of the rows.
 *
 * That reasoning is right about the write and wrong about the read.
 *
 * The write stays as it is: the audit rows are written on the
 * application connection, which does not carry an identity, because the
 * actor of an action may not be the person whose transaction is doing
 * the writing. The insert policy therefore permits the insert.
 *
 * The read is the other matter. An administrator reading the audit log
 * is reading everybody's record, and the application role could read
 * every row of it directly. With the policy below, a row is visible
 * only to a transaction whose user is an administrator, which is what
 * the console already decided and what the database now agrees with.
 *
 * The consequence is that a hole in the API layer can no longer expose
 * the audit log to a non-administrator. The two layers now say the same
 * thing.
 *
 * One consequence is worth stating, because it is easy to trip over: an
 * `INSERT ... RETURNING` applies the SELECT policy to the row it returns,
 * so an insert that returns anything fails unless the caller is an
 * administrator. The write path does not return anything, and must not
 * start to. `AuditService` inserts and executes; if it ever wants the id
 * back, it has to read it as an administrator or not at all.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY`);

  // A policy name is unique within its table, so `DROP POLICY` takes the
  // name and the table and nothing else.
  await knex.raw(`
    DROP POLICY IF EXISTS audit_log_select ON audit_log;
    CREATE POLICY audit_log_select ON audit_log FOR SELECT
      USING (app_is_admin())
  `);

  await knex.raw(`
    DROP POLICY IF EXISTS audit_log_insert ON audit_log;
    CREATE POLICY audit_log_insert ON audit_log FOR INSERT
      WITH CHECK (true)
  `);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`DROP POLICY IF EXISTS audit_log_insert ON audit_log`);
  await knex.raw(`DROP POLICY IF EXISTS audit_log_select ON audit_log`);
  await knex.raw(`ALTER TABLE audit_log DISABLE ROW LEVEL SECURITY`);
};
