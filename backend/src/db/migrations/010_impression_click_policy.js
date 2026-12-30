/**
 * Marking a click on a search result.
 *
 * `article_impressions` records which articles a search surfaced and which
 * of them the reader opened. The insert and the select both have policies;
 * the update did not, so `ClickTrackingService`'s `UPDATE ... SET clicked`
 * matched no rows under Row Level Security and returned success without
 * recording anything.
 *
 * That is worse than an error, because it fails silently: the popularity
 * term in the ranking was reading a column that could never become true,
 * so `0.05 * popularity` contributed nothing to any search result, ever.
 *
 * The update is permitted only on an impression belonging to the reader's own
 * search: a click is a statement about the search that surfaced the article,
 * so it is the searcher's to make. The insert is tightened to match: an
 * impression is written against the searcher's own query, so a row claiming
 * somebody else's query, or an article the search never surfaced, is not
 * something the application should be able to write.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`DROP POLICY IF EXISTS impressions_update ON article_impressions`);
  await knex.raw(`
    CREATE POLICY impressions_update ON article_impressions FOR UPDATE
      USING (
        EXISTS (
          SELECT 1 FROM search_queries q
          WHERE q.id = article_impressions.query_id
            AND q.user_id = app_current_user_id()
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM search_queries q
          WHERE q.id = article_impressions.query_id
            AND q.user_id = app_current_user_id()
        )
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS impressions_insert ON article_impressions`);
  await knex.raw(`
    CREATE POLICY impressions_insert ON article_impressions FOR INSERT
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM search_queries q
          WHERE q.id = article_impressions.query_id
            AND q.user_id = app_current_user_id()
        )
      )
  `);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`DROP POLICY IF EXISTS impressions_update ON article_impressions`);
  await knex.raw(`DROP POLICY IF EXISTS impressions_insert ON article_impressions`);

  await knex.raw(`
    CREATE POLICY impressions_insert ON article_impressions FOR INSERT
      WITH CHECK (true)
  `);
};
