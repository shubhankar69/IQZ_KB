/**
 * The audit columns.
 *
 * Every table in the system (every one except the two knex tables and the
 * append-only `audit_log`) carries the same six columns:
 *
 *   created_at   when the row was written
 *   created_by   who wrote it
 *   updated_at   when it was last changed
 *   updated_by   who changed it
 *   deleted_at   when it was deleted, if it was
 *   deleted_by   who deleted it
 *
 * Before this, each table had whatever the thing it was modelling
 * happened to have: `articles` had an `author_id`, `comments` had a
 * `user_id`, `attachments` had an `uploader_id`, `article_revisions` had
 * an `edited_by`. Nine different names for "who made this row", and no
 * table at all that said when it was last changed.
 *
 * The actor columns are **renamed** to `created_by` rather than copied
 * into it. Two columns that mean the same thing is how a table ends up
 * with two different answers to "who wrote this", and the copy is the
 * one that is wrong.
 *
 * A row that is deleted is **kept**, stamped with who deleted it and
 * when, and hidden from every read. The Row Level Security policies do
 * the hiding, so no query has to remember to ask: a soft-deleted row is
 * invisible to the application exactly as a missing row is, and the
 * trail of who removed what is in the audit log beside it.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  // ---------------------------------------------------------------------
  // 1. One name for "who made this row".
  // ---------------------------------------------------------------------

  await knex.raw(`ALTER TABLE articles RENAME COLUMN author_id TO created_by`);
  await knex.raw(`ALTER TABLE comments RENAME COLUMN user_id TO created_by`);
  await knex.raw(`ALTER TABLE verifications RENAME COLUMN user_id TO created_by`);
  await knex.raw(`ALTER TABLE bookmarks RENAME COLUMN user_id TO created_by`);
  await knex.raw(`ALTER TABLE user_client_access RENAME COLUMN user_id TO created_by`);
  await knex.raw(`ALTER TABLE search_queries RENAME COLUMN user_id TO created_by`);
  await knex.raw(`ALTER TABLE attachments RENAME COLUMN uploader_id TO created_by`);
  await knex.raw(`ALTER TABLE article_revisions RENAME COLUMN edited_by TO created_by`);

  // The constraint keeps its old name otherwise, and the old name says
  // `user_id`, which is no longer a column.
  await knex.raw(`
    ALTER TABLE verifications
      RENAME CONSTRAINT verifications_article_id_user_id_unique
      TO verifications_article_id_created_by_unique
  `);

  // ---------------------------------------------------------------------
  // 2. The six columns, on every table that has not got them.
  // ---------------------------------------------------------------------

  /**
   * The tables that carry the convention.
   *
   * `audit_log` is not among them: it is a log, not a domain table, and
   * the database refuses to update or delete a row of it. A log row is an
   * immutable record of something that happened, so "when was this last
   * changed" has no answer to give.
   */
  const tables = [
    'users',
    'clients',
    'projects',
    'user_client_access',
    'articles',
    'article_code_blocks',
    'attachments',
    'verifications',
    'comments',
    'article_revisions',
    'bookmarks',
    'tags',
    'tag_aliases',
    'article_tags',
    'search_queries',
    'article_impressions',
  ];

  for (const table of tables) {
    await knex.raw(`
      ALTER TABLE ${table}
        ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
        ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
        ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
        ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES users(id) ON DELETE SET NULL
    `);
  }

  /**
   * `created_by` for the tables that had no actor column at all.
   *
   * The renamed tables already have one, and it keeps the constraint it
   * came with: a comment, a verification and a bookmark cannot exist
   * without somebody to have written them.
   */
  for (const table of [
    'users',
    'clients',
    'projects',
    'tag_aliases',
    'article_code_blocks',
    'article_tags',
    'article_impressions',
  ]) {
    await knex.raw(`
      ALTER TABLE ${table}
        ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id) ON DELETE SET NULL
    `);
  }

  // ---------------------------------------------------------------------
  // 3. Backfill.
  // ---------------------------------------------------------------------

  /**
   * The rows that had no timestamp of their own.
   *
   * An impression belongs to a search, a tag link belongs to an article,
   * and a code block belongs to an article, so each takes the time of the
   * thing it belongs to, rather than the time the migration ran.
   */
  await knex.raw(`
    UPDATE article_impressions ai
       SET created_at = q.created_at,
           created_by = q.created_by
      FROM search_queries q
     WHERE q.id = ai.query_id
  `);

  await knex.raw(`
    UPDATE article_tags at
       SET created_at = a.created_at,
           created_by = a.created_by
      FROM articles a
     WHERE a.id = at.article_id
  `);

  await knex.raw(`
    UPDATE article_code_blocks cb
       SET created_by = a.created_by
      FROM articles a
     WHERE a.id = cb.article_id
  `);

  /**
   * `updated_at` for the tables that have just gained it.
   *
   * The column defaulted to `now()`, which is the time of the migration:
   * the time of the *change*, not of the row. A row that has not been
   * changed since it was written was last changed when it was written.
   *
   * `articles` is not in this list: it has always had an `updated_at`,
   * and that one is real.
   */
  for (const table of tables.filter((t) => t !== 'articles')) {
    await knex.raw(`UPDATE ${table} SET updated_at = created_at`);
  }

  /**
   * `updated_by`, where it is known.
   *
   * Where `updated_at` and `created_at` agree, the row has not been changed
   * since it was written, so the creator is the last person to touch it.
   * Where they differ, the row *has* been changed and the database does not
   * know by whom: an honest null rather than a guess.
   */
  for (const table of tables) {
    await knex.raw(`
      UPDATE ${table}
         SET updated_by = created_by
       WHERE updated_by IS NULL AND updated_at = created_at
    `);
  }

  // ---------------------------------------------------------------------
  // 4. The slugs of a deleted row are released.
  // ---------------------------------------------------------------------

  /**
   * A deleted row gives its address back.
   *
   * The slug is the row's public address, and the address of something
   * that has been deleted should be available again: the slug generator
   * proposes a slug, the row is gone, and the address belongs to nobody.
   *
   * The uniqueness is therefore partial: it holds among the rows that are
   * still there. A deleted article keeps the slug it had, so two rows can
   * carry the same one, and only one of them is visible.
   */
  await knex.raw(`ALTER TABLE articles DROP CONSTRAINT IF EXISTS articles_slug_unique`);
  await knex.raw(`
    CREATE UNIQUE INDEX IF NOT EXISTS articles_slug_unique
      ON articles (slug) WHERE deleted_at IS NULL
  `);

  await knex.raw(`ALTER TABLE tags DROP CONSTRAINT IF EXISTS tags_slug_unique`);
  await knex.raw(`
    CREATE UNIQUE INDEX IF NOT EXISTS tags_slug_unique
      ON tags (slug) WHERE deleted_at IS NULL
  `);

  await knex.raw(`ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_slug_unique`);
  await knex.raw(`
    CREATE UNIQUE INDEX IF NOT EXISTS clients_slug_unique
      ON clients (slug) WHERE deleted_at IS NULL
  `);

  await knex.raw(
    `ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_client_id_slug_unique`,
  );
  await knex.raw(`
    CREATE UNIQUE INDEX IF NOT EXISTS projects_client_id_slug_unique
      ON projects (client_id, slug) WHERE deleted_at IS NULL
  `);

  // ---------------------------------------------------------------------
  // 5. The slug check sees every live article.
  // ---------------------------------------------------------------------

  /**
   * Whether a slug is taken.
   *
   * The check used to run as the application role with no user set, so the
   * Row Level Security policy decided what it could see: published and
   * outdated articles, and nothing else. The drafts (and now the deleted
   * articles) were invisible to it, and a slug it proposed could already be
   * in use.
   *
   * This is the same mechanism the display names use: a `SECURITY
   * DEFINER` helper that reads what it needs to read and nothing more.
   * A slug is a public address, so whether it is taken is public
   * information.
   */
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_slug_is_taken(candidate text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT EXISTS (
        SELECT 1 FROM articles a
        WHERE a.slug = candidate AND a.deleted_at IS NULL
      )
    $$
  `);

  // ---------------------------------------------------------------------
  // 6. The policies.
  // ---------------------------------------------------------------------

  /**
   * The clients a user has been granted.
   *
   * A revoked grant is a soft delete, so a revoked grant is still a row,
   * and it must not grant anything.
   */
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_granted_client_ids() RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT COALESCE(array_agg(client_id), '{}'::uuid[])
      FROM user_client_access
      WHERE created_by = app_current_user_id()
        AND deleted_at IS NULL
    $$
  `);

  /**
   * The two rules every policy is built from.
   *
   * `LIVE` says the row is still there. A deleted row is invisible to
   * every read, so it is invisible to the application exactly as a
   * missing row is.
   *
   * `MAY_WRITE` says who may write a row: anybody who can write the table
   * may write a live row, and only the person who deleted a row may write
   * it afterwards, so a deletion can be undone by the hand that made it,
   * and by nobody else.
   */
  const LIVE = 'deleted_at IS NULL';
  const MAY_WRITE = '(deleted_at IS NULL OR deleted_by = app_current_user_id())';

  /** A row that hangs off an article goes when the article goes. */
  const underArticle = (table, column) => `
    EXISTS (
      SELECT 1 FROM articles a
      WHERE a.id = ${table}.${column} AND a.deleted_at IS NULL
    )
  `;

  // -- articles -----------------------------------------------------------

  await knex.raw(`DROP POLICY IF EXISTS articles_select ON articles`);
  await knex.raw(`
    CREATE POLICY articles_select ON articles FOR SELECT
      USING (
        ${LIVE}
        AND (
          app_is_admin()
          OR status = ANY (ARRAY['published'::article_status, 'outdated'::article_status])
          OR created_by = app_current_user_id()
          OR EXISTS (
            SELECT 1 FROM users u
            WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
          )
        )
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS articles_write ON articles`);
  await knex.raw(`
    CREATE POLICY articles_write ON articles FOR ALL
      USING (app_can_write() AND ${MAY_WRITE})
      WITH CHECK (app_can_write() AND ${MAY_WRITE})
  `);

  // -- users --------------------------------------------------------------

  await knex.raw(`DROP POLICY IF EXISTS users_select ON users`);
  await knex.raw(`
    CREATE POLICY users_select ON users FOR SELECT
      USING (${LIVE} AND (id = app_current_user_id() OR app_is_admin()))
  `);

  await knex.raw(`DROP POLICY IF EXISTS users_admin_write ON users`);
  await knex.raw(`
    CREATE POLICY users_admin_write ON users FOR ALL
      USING (app_is_admin() AND ${MAY_WRITE})
      WITH CHECK (app_is_admin() AND ${MAY_WRITE})
  `);

  // -- client access ------------------------------------------------------

  await knex.raw(`DROP POLICY IF EXISTS client_access_select ON user_client_access`);
  await knex.raw(`
    CREATE POLICY client_access_select ON user_client_access FOR SELECT
      USING (
        ${LIVE}
        AND (created_by = app_current_user_id() OR app_is_admin())
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS client_access_admin_write ON user_client_access`);
  await knex.raw(`
    CREATE POLICY client_access_admin_write ON user_client_access FOR ALL
      USING (app_is_admin() AND ${MAY_WRITE})
      WITH CHECK (app_is_admin() AND ${MAY_WRITE})
  `);

  // -- clients and projects ----------------------------------------------

  await knex.raw(`DROP POLICY IF EXISTS clients_select ON clients`);
  await knex.raw(`
    CREATE POLICY clients_select ON clients FOR SELECT
      USING (${LIVE} AND (app_is_admin() OR id = ANY (app_granted_client_ids())))
  `);

  await knex.raw(`DROP POLICY IF EXISTS clients_write ON clients`);
  await knex.raw(`
    CREATE POLICY clients_write ON clients FOR ALL
      USING (app_is_admin() AND ${MAY_WRITE})
      WITH CHECK (app_is_admin() AND ${MAY_WRITE})
  `);

  await knex.raw(`DROP POLICY IF EXISTS projects_select ON projects`);
  await knex.raw(`
    CREATE POLICY projects_select ON projects FOR SELECT
      USING (
        ${LIVE}
        AND (app_is_admin() OR client_id = ANY (app_granted_client_ids()))
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS projects_write ON projects`);
  await knex.raw(`
    CREATE POLICY projects_write ON projects FOR ALL
      USING (
        ${MAY_WRITE}
        AND (app_is_admin() OR client_id = ANY (app_granted_client_ids()))
      )
      WITH CHECK (
        ${MAY_WRITE}
        AND (app_is_admin() OR client_id = ANY (app_granted_client_ids()))
      )
  `);

  // -- the taxonomy -------------------------------------------------------

  await knex.raw(`DROP POLICY IF EXISTS tags_select ON tags`);
  await knex.raw(`
    CREATE POLICY tags_select ON tags FOR SELECT
      USING (${LIVE})
  `);

  await knex.raw(`DROP POLICY IF EXISTS tags_write ON tags`);
  await knex.raw(`
    CREATE POLICY tags_write ON tags FOR ALL
      USING (
        ${MAY_WRITE}
        AND EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
      WITH CHECK (
        ${MAY_WRITE}
        AND EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
  `);

  /**
   * The aliases.
   *
   * `tag_aliases` lost its Row Level Security when migration 013 recreated
   * the table: the policies belonged to the table it dropped, and the new
   * one was created without any. The aliases are the taxonomy's own table
   * and read like it (a filter dimension, not a secret) but "no policy"
   * means "no rule", and the rule is written down here rather than left to
   * chance.
   */
  await knex.raw(`ALTER TABLE tag_aliases ENABLE ROW LEVEL SECURITY`);

  await knex.raw(`DROP POLICY IF EXISTS tag_aliases_select ON tag_aliases`);
  await knex.raw(`
    CREATE POLICY tag_aliases_select ON tag_aliases FOR SELECT
      USING (${LIVE})
  `);

  await knex.raw(`DROP POLICY IF EXISTS tag_aliases_write ON tag_aliases`);
  await knex.raw(`
    CREATE POLICY tag_aliases_write ON tag_aliases FOR ALL
      USING (
        ${MAY_WRITE}
        AND EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
      WITH CHECK (
        ${MAY_WRITE}
        AND EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS article_tags_select ON article_tags`);
  await knex.raw(`
    CREATE POLICY article_tags_select ON article_tags FOR SELECT
      USING (${LIVE})
  `);

  await knex.raw(`DROP POLICY IF EXISTS article_tags_write ON article_tags`);
  await knex.raw(`
    CREATE POLICY article_tags_write ON article_tags FOR ALL
      USING (
        ${MAY_WRITE}
        AND (
          EXISTS (
            SELECT 1 FROM users u
            WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
          )
          OR ${underArticle('article_tags', 'article_id')}
        )
      )
      WITH CHECK (
        ${MAY_WRITE}
        AND (
          EXISTS (
            SELECT 1 FROM users u
            WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
          )
          OR ${underArticle('article_tags', 'article_id')}
        )
      )
  `);

  // -- the rows that hang off an article ---------------------------------

  for (const [table, column] of [
    ['comments', 'article_id'],
    ['verifications', 'article_id'],
    ['attachments', 'article_id'],
    ['article_code_blocks', 'article_id'],
    ['article_revisions', 'article_id'],
    ['bookmarks', 'article_id'],
  ]) {
    await knex.raw(`DROP POLICY IF EXISTS ${table}_select ON ${table}`);
    await knex.raw(`
      CREATE POLICY ${table}_select ON ${table} FOR SELECT
        USING (
          ${LIVE}
          AND ${underArticle(table, column)}
        )
    `);

    await knex.raw(`DROP POLICY IF EXISTS ${table}_write ON ${table}`);
    await knex.raw(`
      CREATE POLICY ${table}_write ON ${table} FOR ALL
        USING (
          ${MAY_WRITE}
          AND app_can_write()
          AND ${underArticle(table, column)}
        )
        WITH CHECK (
          ${MAY_WRITE}
          AND app_can_write()
          AND ${underArticle(table, column)}
        )
    `);
  }

  // -- the search analytics ----------------------------------------------

  await knex.raw(`DROP POLICY IF EXISTS search_queries_select ON search_queries`);
  await knex.raw(`
    CREATE POLICY search_queries_select ON search_queries FOR SELECT
      USING (
        ${LIVE}
        AND (created_by = app_current_user_id() OR app_is_admin())
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS search_queries_insert ON search_queries`);
  await knex.raw(`
    CREATE POLICY search_queries_insert ON search_queries FOR INSERT
      WITH CHECK (
        ${LIVE}
        AND (created_by = app_current_user_id() OR created_by IS NULL)
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS impressions_select ON article_impressions`);
  await knex.raw(`
    CREATE POLICY impressions_select ON article_impressions FOR SELECT
      USING (
        ${LIVE}
        AND ${underArticle('article_impressions', 'article_id')}
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS impressions_insert ON article_impressions`);
  await knex.raw(`
    CREATE POLICY impressions_insert ON article_impressions FOR INSERT
      WITH CHECK (
        ${LIVE}
        AND EXISTS (
          SELECT 1 FROM search_queries q
          WHERE q.id = article_impressions.query_id
            AND q.created_by = app_current_user_id()
            AND q.deleted_at IS NULL
        )
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS impressions_update ON article_impressions`);
  await knex.raw(`
    CREATE POLICY impressions_update ON article_impressions FOR UPDATE
      USING (
        ${LIVE}
        AND EXISTS (
          SELECT 1 FROM search_queries q
          WHERE q.id = article_impressions.query_id
            AND q.created_by = app_current_user_id()
            AND q.deleted_at IS NULL
        )
      )
      WITH CHECK (
        ${LIVE}
        AND EXISTS (
          SELECT 1 FROM search_queries q
          WHERE q.id = article_impressions.query_id
            AND q.created_by = app_current_user_id()
            AND q.deleted_at IS NULL
        )
      )
  `);
};

exports.down = async function down(knex) {
  await knex.raw(`DROP FUNCTION IF EXISTS app_slug_is_taken(text)`);

  await knex.raw(`ALTER TABLE articles RENAME COLUMN created_by TO author_id`);
  await knex.raw(`ALTER TABLE comments RENAME COLUMN created_by TO user_id`);
  await knex.raw(`ALTER TABLE verifications RENAME COLUMN created_by TO user_id`);
  await knex.raw(`ALTER TABLE bookmarks RENAME COLUMN created_by TO user_id`);
  await knex.raw(`ALTER TABLE user_client_access RENAME COLUMN created_by TO user_id`);
  await knex.raw(`ALTER TABLE search_queries RENAME COLUMN created_by TO user_id`);
  await knex.raw(`ALTER TABLE attachments RENAME COLUMN created_by TO uploader_id`);
  await knex.raw(`ALTER TABLE article_revisions RENAME COLUMN created_by TO edited_by`);

  /**
   * The columns that were added rather than renamed.
   *
   * The renamed tables keep their `created_at` and `updated_at`, which
   * they always had; the others gained them here.
   */
  for (const table of [
    'users',
    'clients',
    'projects',
    'tag_aliases',
    'article_code_blocks',
    'article_tags',
    'article_impressions',
  ]) {
    await knex.raw(`
      ALTER TABLE ${table}
        DROP COLUMN IF EXISTS created_by,
        DROP COLUMN IF EXISTS updated_by,
        DROP COLUMN IF EXISTS deleted_by,
        DROP COLUMN IF EXISTS deleted_at
    `);
  }

  for (const table of [
    'user_client_access',
    'articles',
    'attachments',
    'verifications',
    'comments',
    'article_revisions',
    'bookmarks',
    'tags',
    'search_queries',
  ]) {
    await knex.raw(`
      ALTER TABLE ${table}
        DROP COLUMN IF EXISTS updated_by,
        DROP COLUMN IF EXISTS deleted_by,
        DROP COLUMN IF EXISTS deleted_at
    `);
  }
};
