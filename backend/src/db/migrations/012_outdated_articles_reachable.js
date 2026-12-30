/**
 * An outdated article stays reachable.
 *
 * Marking an article outdated is a curator's statement that the fix may no
 * longer apply: the version it was verified against has moved on. It is not a
 * statement that the article should disappear: the knowledge that *was*
 * recorded is still knowledge, and a developer searching for it today should
 * find it, ranked below the articles that are current.
 *
 * That is what the ranking says too: `RANKING_PENALTIES.outdated` demotes an
 * outdated article by half and its own comment says it is "demoted but still
 * reachable". A penalty that can never fire is not a penalty. §15.5 calls
 * that out: "a constant that nothing reads is a rule nothing enforces".
 *
 * Two things stood between the intent and the behaviour.
 *
 * The search filtered on `status = 'published'`, so an outdated article
 * never entered the result set and the penalty never applied to it.
 *
 * The select policy on `articles` admitted a row only when it was published,
 * or the reader was its author, or the reader was a curator. Even with the
 * search fixed, an outdated article would have been matched and then filtered
 * out by the policy: visible to its author, invisible to everybody else.
 *
 * Both are changed here. The policy now admits an outdated article to
 * everybody, on the same terms as a published one: a draft is still private
 * to its author and the curators, and an archived article is out of
 * circulation entirely.
 *
 * `archived` is deliberately not included. Archiving is the stronger
 * statement (the article is withdrawn) while `outdated` is a qualifier on an
 * article that is still live.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    DROP POLICY IF EXISTS articles_select ON articles;
    CREATE POLICY articles_select ON articles FOR SELECT
      USING (
        app_is_admin()
        OR status IN ('published', 'outdated')
        OR author_id = app_current_user_id()
        OR EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
  `);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`
    DROP POLICY IF EXISTS articles_select ON articles;
    CREATE POLICY articles_select ON articles FOR SELECT
      USING (
        app_is_admin()
        OR status = 'published'
        OR author_id = app_current_user_id()
        OR EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
  `);
};
