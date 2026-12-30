/**
 * The tag similarities a curator has decided to ignore.
 *
 * The near-duplicate list is a worklist: it pairs every free-form tag with
 * the curated tag it most resembles, and asks a curator to merge them or
 * leave them alone. Merging rewrites the references; leaving them alone
 * needs no record until the next run of the worklist, which asks the same
 * question again.
 *
 * Some pairs are not duplicates at all. "Data migration" and "Migration"
 * are 67% alike by trigram and nothing else; a curator who merges them
 * files articles under the wrong name. The decision to leave them alone
 * is worth keeping.
 *
 * So the pair is recorded here, and the worklist stops asking about it.
 * The record is a *pair* and not a tag: a free-form tag can resemble one
 * curated tag and be nothing like another, and ignoring one of them says
 * nothing about the other.
 *
 * An ignored pair can be un-ignored: a curator who changes their mind
 * should not have to edit the database. The undo is a soft delete, so the
 * decision and its reversal are both on the record.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS tag_similarity_ignores (
      tag_id            uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      canonical_tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      created_at       timestamptz NOT NULL DEFAULT now(),
      created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
      updated_at       timestamptz NOT NULL DEFAULT now(),
      updated_by       uuid REFERENCES users(id) ON DELETE SET NULL,
      deleted_at       timestamptz,
      deleted_by       uuid REFERENCES users(id) ON DELETE SET NULL,
      PRIMARY KEY (tag_id, canonical_tag_id),
      CONSTRAINT tag_similarity_ignores_distinct
        CHECK (tag_id <> canonical_tag_id)
    )
  `);

  await knex.raw(`CREATE INDEX IF NOT EXISTS tag_similarity_ignores_canonical
    ON tag_similarity_ignores (canonical_tag_id)`);

  /**
   * The taxonomy's own table, and read like it: a filter dimension, not
   * a secret. Written by the curators who decide.
   */
  await knex.raw(`ALTER TABLE tag_similarity_ignores ENABLE ROW LEVEL SECURITY`);

  /**
   * The read policy does not hide the deleted rows.
   *
   * Postgres requires the new row of an `UPDATE` to satisfy the read
   * policies as well, so a row cannot be updated into a state the read
   * policy hides: the soft delete would be rejected by the database with
   * "new row violates row-level security policy". The ignored pairs are
   * therefore filtered by the queries that read them, the same as
   * everywhere else in the system.
   */
  await knex.raw(`
    CREATE POLICY tag_similarity_ignores_select ON tag_similarity_ignores FOR SELECT
      USING (true)
  `);

  await knex.raw(`
    CREATE POLICY tag_similarity_ignores_insert ON tag_similarity_ignores FOR INSERT
      WITH CHECK (
        (deleted_at IS NULL OR deleted_by = app_current_user_id())
        AND EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
  `);

  await knex.raw(`
    CREATE POLICY tag_similarity_ignores_update ON tag_similarity_ignores FOR UPDATE
      USING (
        (deleted_at IS NULL OR deleted_by = app_current_user_id())
        AND EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
      WITH CHECK (
        (deleted_at IS NULL OR deleted_by = app_current_user_id())
        AND EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
  `);

  await knex.raw(`
    CREATE POLICY tag_similarity_ignores_delete ON tag_similarity_ignores FOR DELETE
      USING (
        (deleted_at IS NULL OR deleted_by = app_current_user_id())
        AND EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
  `);
};

exports.down = async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS tag_similarity_ignores`);
};
