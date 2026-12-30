/**
 * Bounding the work a search does.
 *
 * A search is the most expensive thing this API does, and until now it was
 * the most expensive thing in a way that grew. Every search read the whole
 * article corpus and, for every article that matched, counted the rows in
 * two other tables. Those counts were sequential scans, because there was
 * no index to answer them with, so the cost of one search was:
 *
 *     (articles that matched) x (rows in article_impressions)
 *
 * On the development database that is 291 x 27,979, about eight million
 * row visits, and it took half a second. Every row written by a search
 * made the next search slower, so the cost was not a cost: it was a debt
 * that every signed-in user could take on, and the lowest-privileged role
 * could take on as much as it liked.
 *
 * Three things bound it.
 *
 *   1. The counters. The number of impressions and clicks an article has
 *      is a fact about the article, so it lives on the article, the same
 *      way the number of views it has does. The search reads two integers
 *      on a row it is already reading, and never touches the impression
 *      table at all. That matters more than it looks: reading the
 *      impression table is subject to the row level security policy, and
 *      that policy asks whether the article is visible, once per impression
 *      row. So the cost of the count was not the count: it was the count
 *      times the security check, and it grew with the number of searches
 *      that had ever been run.
 *
 *   2. The retention window. The rows are analytics: they say which
 *      articles a search surfaced, and once a search is old enough that
 *      nobody is going to click anything in it, the row is worth nothing
 *      to anybody and is pure cost to every future search. The purge
 *      function below removes them, and the application calls it on a
 *      timer.
 *
 *   3. The `created_at` indexes, which are what make the purge cheap.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  /**
   * The counters.
   *
   * They are the same kind of thing as `view_count`: a number that is
   * about the article rather than about the event, kept on the article so
   * that reading it costs nothing.
   */
  await knex.raw(`
    ALTER TABLE articles
      ADD COLUMN IF NOT EXISTS impression_count integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS click_count integer NOT NULL DEFAULT 0
  `);

  /**
   * The backfill.
   *
   * The counters have to start at the truth, or the first search after
   * this migration would rank every article as though nobody had ever
   * opened it.
   */
  await knex.raw(`
    UPDATE articles a
       SET impression_count = s.impressions,
           click_count = s.clicks
      FROM (
        SELECT ai.article_id,
               count(*)::int AS impressions,
               count(*) FILTER (WHERE ai.clicked)::int AS clicks
          FROM article_impressions ai
         WHERE ai.deleted_at IS NULL
         GROUP BY ai.article_id
      ) s
     WHERE s.article_id = a.id
  `);

  /**
   * The counter.
   *
   * The trigger fires on the insert and on the update, and nowhere else.
   * The insert is a new impression. The update is a click: the impression
   * was there and now it has been clicked, which is the only change that
   * moves the click count.
   *
   * It runs as the owner of the schema, which is what lets a viewer
   * count an impression: the reader may search and may not change an
   * article, and a count is not a change to the article. The same
   * reasoning, and the same pattern, as `app_count_article_view`.
   *
   * A deletion is not handled here. The only thing that removes an
   * impression is the purge below, and the purge sets the counters
   * itself, which is cheaper than a trigger firing for every row of a
   * bulk delete and cheaper than the counters drifting away from the rows
   * they count.
   */
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_count_article_impression() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        UPDATE articles a
           SET impression_count = a.impression_count + 1
         WHERE a.id = NEW.article_id;

        /**
         * An impression that arrives already clicked is a click that has
         * already happened. The application never writes one, but the
         * counter has to agree with the rows whatever wrote them.
         */
        IF NEW.clicked THEN
          UPDATE articles a
             SET click_count = a.click_count + 1
           WHERE a.id = NEW.article_id;
        END IF;

        RETURN NEW;
      END IF;

      IF NEW.clicked AND NOT OLD.clicked THEN
        UPDATE articles a
           SET click_count = a.click_count + 1
         WHERE a.id = NEW.article_id;
      END IF;

      RETURN NEW;
    END
    $$
  `);

  await knex.raw(`
    CREATE TRIGGER article_impressions_count
      AFTER INSERT OR UPDATE ON article_impressions
      FOR EACH ROW EXECUTE FUNCTION app_count_article_impression()
  `);

  /**
   * The purge reads by age.
   */
  await knex.raw(`
    CREATE INDEX IF NOT EXISTS article_impressions_created_at_idx
      ON article_impressions (created_at)
  `);

  await knex.raw(`
    CREATE INDEX IF NOT EXISTS search_queries_created_at_idx
      ON search_queries (created_at)
  `);

  /**
   * Removing the search analytics that have aged out.
   *
   * The function is `SECURITY DEFINER` because the application role is not
   * allowed to delete a `search_queries` row: there is no delete policy
   * on the table, which is what makes the analytics append-only to
   * everybody else. The retention job is the one thing that may remove
   * them, and it may remove them only by age.
   *
   * `search_path` is pinned to `public, pg_temp` so that the function
   * cannot be redirected through a schema the caller controls, and the
   * function is granted to the application role rather than to `PUBLIC`,
   * so an ordinary query cannot call it by accident.
   *
   * The impressions go first, and the queries after, because an
   * impression refers to the query it belongs to and the referential
   * action would take them anyway. Doing it in this order means the
   * deletion of a query never has to cascade through a policy the
   * application role does not hold.
   *
   * The counters are set from what is left rather than decremented one by
   * one, because a purge can remove tens of thousands of rows at once and
   * one statement that sets the truth is cheaper than one statement per
   * row.
   */
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_purge_search_analytics(retention_days integer)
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

      DELETE FROM article_impressions
       WHERE created_at < cutoff;

      GET DIAGNOSTICS removed = ROW_COUNT;

      DELETE FROM search_queries
       WHERE created_at < cutoff;

      UPDATE articles a
         SET impression_count = COALESCE(s.impressions, 0),
             click_count = COALESCE(s.clicks, 0)
        FROM (
          SELECT x.id AS article_id,
                 count(i.article_id) AS impressions,
                 count(i.article_id) FILTER (WHERE i.clicked) AS clicks
            FROM articles x
            LEFT JOIN article_impressions i
              ON i.article_id = x.id
             AND i.deleted_at IS NULL
           GROUP BY x.id
        ) s
       WHERE a.id = s.article_id;

      RETURN removed;
    END
    $$
  `);

  await knex.raw(`REVOKE ALL ON FUNCTION app_purge_search_analytics(integer) FROM PUBLIC`);
  await knex.raw(`GRANT EXECUTE ON FUNCTION app_purge_search_analytics(integer) TO iqz_app`);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`REVOKE ALL ON FUNCTION app_purge_search_analytics(integer) FROM iqz_app`);
  await knex.raw(`DROP FUNCTION IF EXISTS app_purge_search_analytics(integer)`);

  await knex.raw(`DROP TRIGGER IF EXISTS article_impressions_count ON article_impressions`);
  await knex.raw(`DROP FUNCTION IF EXISTS app_count_article_impression()`);

  await knex.raw(`DROP INDEX IF EXISTS search_queries_created_at_idx`);
  await knex.raw(`DROP INDEX IF EXISTS article_impressions_created_at_idx`);

  await knex.raw(`
    ALTER TABLE articles
      DROP COLUMN IF EXISTS impression_count,
      DROP COLUMN IF EXISTS click_count
  `);
};
