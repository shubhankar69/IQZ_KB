/**
 * Row Level Security.
 *
 * This is the backstop. The service layer scopes every query by the
 * requesting user's client grants, but RLS means a bug in one WHERE clause
 * cannot leak another client's article.
 *
 * How the current user reaches a policy:
 *   1. The API opens a transaction.
 *   2. It calls `set_config('app.user_id', <uuid>, true)` (transaction-local).
 *   3. It runs the query inside that transaction.
 *
 * The helper functions are SECURITY DEFINER and owned by the migration role
 * (a superuser), so they bypass RLS. That avoids infinite recursion, which
 * would otherwise occur if a policy on `users` consulted a helper that read
 * `users`.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  // ---------------------------------------------------------------------
  // Application role
  //
  // The local docker stack creates this role in its init script, but a
  // managed Postgres will not have it. Creating it here keeps the
  // migrations self-contained.
  // ---------------------------------------------------------------------
  await knex.raw(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'iqz_app') THEN
        CREATE ROLE iqz_app LOGIN PASSWORD 'iqz_app_dev';
      END IF;
    END $$
  `);

  // ---------------------------------------------------------------------
  // Helper functions
  // ---------------------------------------------------------------------
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT nullif(current_setting('app.user_id', true), '')::uuid
    $$
  `);

  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT EXISTS (
        SELECT 1 FROM users u
        WHERE u.id = app_current_user_id() AND u.role = 'admin'
      )
    $$
  `);

  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_granted_client_ids() RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT COALESCE(array_agg(client_id), '{}'::uuid[])
      FROM user_client_access
      WHERE user_id = app_current_user_id()
    $$
  `);

  // Whether the current user is allowed to author content at all.
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_can_write() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT EXISTS (
        SELECT 1 FROM users u
        WHERE u.id = app_current_user_id() AND u.role IN ('admin','editor','developer')
      )
    $$
  `);

  // ---------------------------------------------------------------------
  // Enable RLS
  // ---------------------------------------------------------------------
  const protectedTables = [
    'users',
    'user_client_access',
    'clients',
    'projects',
    'articles',
    'article_code_blocks',
    'attachments',
    'verifications',
    'comments',
    'article_revisions',
    'bookmarks',
    'search_queries',
    'article_impressions',
    'tags',
    'tag_aliases',
    'article_tags',
  ];

  for (const table of protectedTables) {
    await knex.raw(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
  }

  // ---------------------------------------------------------------------
  // users
  // ---------------------------------------------------------------------
  await knex.raw(`
    CREATE POLICY users_select ON users FOR SELECT
      USING (id = app_current_user_id() OR app_is_admin())
  `);
  await knex.raw(`
    CREATE POLICY users_admin_write ON users FOR ALL
      USING (app_is_admin())
      WITH CHECK (app_is_admin())
  `);

  // ---------------------------------------------------------------------
  // user_client_access
  // ---------------------------------------------------------------------
  await knex.raw(`
    CREATE POLICY client_access_select ON user_client_access FOR SELECT
      USING (user_id = app_current_user_id() OR app_is_admin())
  `);
  await knex.raw(`
    CREATE POLICY client_access_admin_write ON user_client_access FOR ALL
      USING (app_is_admin())
      WITH CHECK (app_is_admin())
  `);

  // ---------------------------------------------------------------------
  // articles: the core isolation policy
  //
  // An article is visible when:
  //   - the user is an admin, OR
  //   - it is scoped `general` (cross-client knowledge), OR
  //   - it belongs to a client the user has been granted, OR
  //   - it belongs to a project whose client the user has been granted.
  // ---------------------------------------------------------------------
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

  // ---------------------------------------------------------------------
  // Child tables
  //
  // Because `articles` has RLS enabled, a policy that merely checks the
  // parent row exists automatically inherits the parent's visibility. A
  // comment on an article the user cannot see is therefore invisible too.
  // ---------------------------------------------------------------------
  const childTables = [
    'article_code_blocks',
    'attachments',
    'verifications',
    'comments',
    'article_revisions',
    'bookmarks',
  ];

  for (const table of childTables) {
    await knex.raw(`
      CREATE POLICY ${table}_select ON ${table} FOR SELECT
        USING (EXISTS (SELECT 1 FROM articles a WHERE a.id = ${table}.article_id))
    `);
    await knex.raw(`
      CREATE POLICY ${table}_write ON ${table} FOR ALL
        USING (
          app_can_write()
          AND EXISTS (SELECT 1 FROM articles a WHERE a.id = ${table}.article_id)
        )
        WITH CHECK (
          app_can_write()
          AND EXISTS (SELECT 1 FROM articles a WHERE a.id = ${table}.article_id)
        )
    `);
  }

  // ---------------------------------------------------------------------
  // Search analytics
  // ---------------------------------------------------------------------
  await knex.raw(`
    CREATE POLICY search_queries_select ON search_queries FOR SELECT
      USING (user_id = app_current_user_id() OR app_is_admin())
  `);
  await knex.raw(`
    CREATE POLICY search_queries_insert ON search_queries FOR INSERT
      WITH CHECK (user_id = app_current_user_id() OR user_id IS NULL)
  `);
  await knex.raw(`
    CREATE POLICY impressions_select ON article_impressions FOR SELECT
      USING (EXISTS (SELECT 1 FROM articles a WHERE a.id = article_impressions.article_id))
  `);
  await knex.raw(`
    CREATE POLICY impressions_insert ON article_impressions FOR INSERT
      WITH CHECK (true)
  `);

  // ---------------------------------------------------------------------
  // Taxonomy: readable by everyone, writable by curators.
  // ---------------------------------------------------------------------
  await knex.raw(`
    CREATE POLICY tags_select ON tags FOR SELECT USING (true)
  `);
  await knex.raw(`
    CREATE POLICY tags_write ON tags FOR ALL
      USING (
        EXISTS (SELECT 1 FROM users u
                WHERE u.id = app_current_user_id() AND u.role IN ('admin','editor'))
      )
      WITH CHECK (
        EXISTS (SELECT 1 FROM users u
                WHERE u.id = app_current_user_id() AND u.role IN ('admin','editor'))
      )
  `);
  await knex.raw(`CREATE POLICY tag_aliases_select ON tag_aliases FOR SELECT USING (true)`);
  await knex.raw(`
    CREATE POLICY tag_aliases_write ON tag_aliases FOR ALL
      USING (
        EXISTS (SELECT 1 FROM users u
                WHERE u.id = app_current_user_id() AND u.role IN ('admin','editor'))
      )
      WITH CHECK (
        EXISTS (SELECT 1 FROM users u
                WHERE u.id = app_current_user_id() AND u.role IN ('admin','editor'))
      )
  `);
  await knex.raw(`CREATE POLICY article_tags_select ON article_tags FOR SELECT USING (true)`);
  await knex.raw(`
    CREATE POLICY article_tags_write ON article_tags FOR ALL
      USING (
        EXISTS (SELECT 1 FROM users u
                WHERE u.id = app_current_user_id() AND u.role IN ('admin','editor'))
        OR EXISTS (SELECT 1 FROM articles a WHERE a.id = article_tags.article_id)
      )
      WITH CHECK (
        EXISTS (SELECT 1 FROM users u
                WHERE u.id = app_current_user_id() AND u.role IN ('admin','editor'))
        OR EXISTS (SELECT 1 FROM articles a WHERE a.id = article_tags.article_id)
      )
  `);

  // ---------------------------------------------------------------------
  // Clients and projects are visible only if the user has a grant on the
  // client. Admin sees everything.
  // ---------------------------------------------------------------------
  await knex.raw(`
    CREATE POLICY clients_select ON clients FOR SELECT
      USING (app_is_admin() OR id = ANY (app_granted_client_ids()))
  `);
  await knex.raw(`
    CREATE POLICY clients_write ON clients FOR ALL
      USING (app_is_admin())
      WITH CHECK (app_is_admin())
  `);
  await knex.raw(`
    CREATE POLICY projects_select ON projects FOR SELECT
      USING (
        app_is_admin()
        OR client_id = ANY (app_granted_client_ids())
      )
  `);
  await knex.raw(`
    CREATE POLICY projects_write ON projects FOR ALL
      USING (
        app_is_admin()
        OR client_id = ANY (app_granted_client_ids())
      )
      WITH CHECK (
        app_is_admin()
        OR client_id = ANY (app_granted_client_ids())
      )
  `);

  // ---------------------------------------------------------------------
  // Grants for the application role.
  // ---------------------------------------------------------------------
  await knex.raw(`
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO iqz_app
  `);
  await knex.raw(`
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO iqz_app
  `);

  // Schema-level usage. The `public` schema is per-database, so this has to
  // be granted from a connection to the application database, which is where
  // the migrations run.
  await knex.raw(`GRANT USAGE ON SCHEMA public TO iqz_app`);

  // Cover tables added by later migrations, so the grant survives a fresh
  // managed-Postgres install where the docker init script never ran.
  await knex.raw(`
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO iqz_app
  `);
  await knex.raw(`
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO iqz_app
  `);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`
    DO $$
    DECLARE r RECORD;
    BEGIN
      FOR r IN (SELECT policyname, tablename FROM pg_policies WHERE schemaname = 'public')
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', r.policyname, r.tablename);
      END LOOP;
    END $$
  `);

  await knex.raw(`DROP FUNCTION IF EXISTS app_current_user_id()`);
  await knex.raw(`DROP FUNCTION IF EXISTS app_is_admin()`);
  await knex.raw(`DROP FUNCTION IF EXISTS app_granted_client_ids()`);
  await knex.raw(`DROP FUNCTION IF EXISTS app_can_write()`);

  await knex.raw(`ALTER TABLE users NO FORCE ROW LEVEL SECURITY`);
  await knex.raw(`ALTER TABLE articles NO FORCE ROW LEVEL SECURITY`);

  const tables = [
    'users',
    'user_client_access',
    'articles',
    'article_code_blocks',
    'attachments',
    'verifications',
    'comments',
    'article_revisions',
    'bookmarks',
    'search_queries',
    'article_impressions',
    'tags',
    'tag_aliases',
    'article_tags',
    'clients',
    'projects',
  ];

  for (const table of tables) {
    await knex.raw(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
  }
};
