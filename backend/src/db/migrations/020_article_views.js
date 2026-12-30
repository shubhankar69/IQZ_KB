/**
 * The views.
 *
 * A view is a person opening an article. It used to be counted by reading the
 * article: the counter went up on every GET, which meant the article was
 * fetched again for any reason at all (a verification, a comment, the window
 * regaining focus) and every one of those fetches was counted as a reader
 * arriving. The number on the sidebar was a count of refetches.
 *
 * So a view is recorded rather than inferred. The web app says when
 * somebody opened the article, and this table is where that is written
 * down.
 *
 * A reader counts once an hour per article. The uniqueness is on the
 * article, the reader and the hour, so the second open inside the hour is
 * refused by the index rather than by a rule somebody has to remember, and
 * the counter moves by one however many times the page is reloaded.
 *
 * The counter itself stays on the article row, where it has always been. A
 * trigger moves it, because a reader who opens an article is not necessarily
 * allowed to write to it (a viewer may read an article and may not change
 * one) and the trigger runs with the rights of the database rather than the
 * rights of the reader.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS article_views (
      id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      article_id  uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
      user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      viewed_hour timestamptz NOT NULL DEFAULT date_trunc('hour', now()),
      created_at  timestamptz NOT NULL DEFAULT now(),
      created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
      updated_at  timestamptz NOT NULL DEFAULT now(),
      updated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
      deleted_at  timestamptz,
      deleted_by  uuid REFERENCES users(id) ON DELETE SET NULL,
      CONSTRAINT article_views_once_an_hour
        UNIQUE (article_id, user_id, viewed_hour)
    )
  `);

  await knex.raw(`CREATE INDEX IF NOT EXISTS article_views_article
    ON article_views (article_id)`);

  /**
   * Who may read the views.
   *
   * A reader sees their own (it is their reading history) and an
   * administrator sees everybody's. Nobody else's.
   */
  await knex.raw(`ALTER TABLE article_views ENABLE ROW LEVEL SECURITY`);

  await knex.raw(`
    CREATE POLICY article_views_select ON article_views FOR SELECT
      USING (user_id = app_current_user_id() OR app_is_admin())
  `);

  /**
   * Who may record a view.
   *
   * A reader may record that they read an article, and only for themselves.
   * The article has to be one they can see, and that is not decided here: the
   * subquery reads `articles` under the caller's own rights, so the article's
   * read policy decides. A draft that belongs to somebody else cannot be
   * counted by a reader who cannot open it.
   */
  await knex.raw(`
    CREATE POLICY article_views_insert ON article_views FOR INSERT
      WITH CHECK (
        deleted_at IS NULL
        AND user_id = app_current_user_id()
        AND EXISTS (
          SELECT 1 FROM articles a
          WHERE a.id = article_views.article_id
        )
      )
  `);

  await knex.raw(`
    CREATE POLICY article_views_update ON article_views FOR UPDATE
      USING (app_is_admin())
      WITH CHECK (app_is_admin())
  `);

  await knex.raw(`
    CREATE POLICY article_views_delete ON article_views FOR DELETE
      USING (app_is_admin())
  `);

  /**
   * The counter.
   *
   * The trigger fires on the insert and nowhere else, so the second open
   * inside the hour (which the unique constraint refuses to insert) does not
   * move the number.
   *
   * It runs as the owner of the schema, which is what lets a viewer count
   * a view: the reader may read the article and may not write to it, and
   * the count is not a change to the article.
   */
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_count_article_view() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    BEGIN
      UPDATE articles a
         SET view_count = a.view_count + 1
       WHERE a.id = NEW.article_id;

      RETURN NEW;
    END
    $$
  `);

  await knex.raw(`
    CREATE TRIGGER article_views_count
      AFTER INSERT ON article_views
      FOR EACH ROW EXECUTE FUNCTION app_count_article_view()
  `);
};

exports.down = async function down(knex) {
  await knex.raw(`DROP TRIGGER IF EXISTS article_views_count ON article_views`);
  await knex.raw(`DROP FUNCTION IF EXISTS app_count_article_view()`);
  await knex.raw(`DROP TABLE IF EXISTS article_views`);
};
