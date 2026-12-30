/**
 * Remove the `scope` concept.
 *
 * Scope was the *audience* dimension of an article: `general` (cross-client),
 * `client`, or `project`. It existed so that one client's articles would not
 * surface in another client's search results.
 *
 * IQZ developers already have access to every client's code, so gating the
 * knowledge base on it added friction without adding protection. Every
 * signed-in developer now sees every published article.
 *
 * What is kept:
 *
 *   - `client_id` / `project_id`: attribution, not access control. They say
 *     where an issue came from and drive the Browse grouping.
 *   - `classification`: handling, not audience. `secret` content stays out
 *     of search snippets and unfiltered results, and revealing it is still
 *     audited.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  // The scope-consistency constraint is meaningless without scope.
  await knex.raw(`ALTER TABLE articles DROP CONSTRAINT IF EXISTS articles_scope_consistency`);

  // Visibility is now: published articles are visible to everyone; drafts
  // are visible to their author and to curators.
  await knex.raw(`DROP POLICY IF EXISTS articles_select ON articles`);
  await knex.raw(`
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

  // Writes no longer depend on scope either.
  await knex.raw(`DROP POLICY IF EXISTS articles_write ON articles`);
  await knex.raw(`
    CREATE POLICY articles_write ON articles FOR ALL
      USING (app_can_write())
      WITH CHECK (app_can_write())
  `);

  await knex.raw(`ALTER TABLE articles DROP COLUMN IF EXISTS scope`);

  await knex.raw(`DROP TYPE IF EXISTS article_scope`);
};

/** @type {import('knex').Knex} */
exports.down = async function up(knex) {
  await knex.raw(`CREATE TYPE article_scope AS ENUM ('general', 'client', 'project')`);

  await knex.raw(
    `ALTER TABLE articles ADD COLUMN scope article_scope NOT NULL DEFAULT 'client'`,
  );

  await knex.raw(`
    ALTER TABLE articles ADD CONSTRAINT articles_scope_consistency CHECK (
      (scope = 'general' AND classification = 'general_knowledge'
         AND client_id IS NULL AND project_id IS NULL)
      OR (scope = 'client'  AND client_id IS NOT NULL)
      OR (scope = 'project' AND project_id IS NOT NULL)
    )
  `);

  await knex.raw(`DROP POLICY IF EXISTS articles_select ON articles`);
  await knex.raw(`
    CREATE POLICY articles_select ON articles FOR SELECT
      USING (
        app_is_admin()
        OR scope = 'general'
        OR client_id = ANY (app_granted_client_ids())
        OR project_id IN (
          SELECT p.id FROM projects p
          WHERE p.client_id = ANY (app_granted_client_ids())
        )
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS articles_write ON articles`);
  await knex.raw(`
    CREATE POLICY articles_write ON articles FOR ALL
      USING (
        app_can_write()
        AND (
          app_is_admin()
          OR scope = 'general'
          OR client_id = ANY (app_granted_client_ids())
          OR project_id IN (
            SELECT p.id FROM projects p
            WHERE p.client_id = ANY (app_granted_client_ids())
          )
        )
      )
      WITH CHECK (
        app_can_write()
        AND (
          app_is_admin()
          OR scope = 'general'
          OR client_id = ANY (app_granted_client_ids())
          OR project_id IN (
            SELECT p.id FROM projects p
            WHERE p.client_id = ANY (app_granted_client_ids())
          )
        )
      )
  `);
};
