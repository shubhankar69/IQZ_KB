/**
 * A contributor may create a free-form tag.
 *
 * An author who writes a tag that is not in the taxonomy yet means for it
 * to exist: the tag is the thing they are calling the problem, and
 * dropping it because nobody curated it yet loses the word they searched
 * for. The service already says as much: "an unknown tag created by a
 * non-curator stays free-form until a curator promotes it."
 *
 * The write policy did not say that. It required an editor or an admin
 * for *any* tag row, so a developer's new tag was refused by the
 * database as a policy violation: a 500 for a tag the author had simply
 * typed. The policy was stricter than the behaviour it was supposed to
 * describe.
 *
 * So the policy is brought into line with what the taxonomy already
 * works like:
 *
 *   - A curator may create any tag, curated kinds included.
 *   - A contributor may create a free-form tag and nothing else. The
 *     curated kinds (technology, category, error_code, environment,
 *     layer) and the canonical flag are a curator's decisions, because
 *     they are what the taxonomy is organised around.
 *
 * A free-form tag created this way can be promoted later, by a curator,
 * which is the step that makes it canonical and files it under the tag it
 * resembles.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`DROP POLICY IF EXISTS tags_insert ON tags`);

  await knex.raw(`
    CREATE POLICY tags_insert ON tags FOR INSERT
      WITH CHECK (
        (
          EXISTS (
            SELECT 1 FROM users u
            WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
          )
          OR (kind = 'freeform' AND is_canonical = false)
        )
        AND (deleted_at IS NULL OR deleted_by = app_current_user_id())
      )
  `);
};

exports.down = async function down(knex) {
  await knex.raw(`DROP POLICY IF EXISTS tags_insert ON tags`);

  await knex.raw(`
    CREATE POLICY tags_insert ON tags FOR INSERT
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
        AND (deleted_at IS NULL OR deleted_by = app_current_user_id())
      )
  `);
};
