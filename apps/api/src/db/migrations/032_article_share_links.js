/**
 * Share links for secret articles.
 *
 * A `secret` article is not in a search or a list for anybody but its
 * author and the curators, and it is not readable at all by a developer
 * who holds no grant on its client (migration 031). That is the rule the
 * classification and the grants are for, and it leaves one thing
 * unsaid: how the author hands the article to somebody who needs it.
 *
 * Until now the answer was "copy the address out of the browser", and
 * the address only worked for a reader the policies already admitted.
 * So this adds the share link: the author, an editor or an administrator
 * creates a link for one article, and any signed-in colleague who has
 * the link can open that article, whoever they are and whatever they
 * are granted.
 *
 * What a link does and does not do:
 *
 *   - It admits one article, and only to a request that presents the
 *     token. Nothing else in the knowledge base moves.
 *   - It admits that article to a reader who could not otherwise see it,
 *     so the body is still withheld until the reader reveals it, and the
 *     reveal is written to the audit log with the link's id (migration
 *     018's rule, unchanged). Creating a link and revoking one are
 *     recorded too.
 *   - It does not make an article discoverable. The link is not in a
 *     search, a list or a facet for the reader who holds it: they have
 *     to be given the address.
 *   - It only works while the article is in the knowledge base. A draft
 *     and an archived article are not reachable through a link, whatever
 *     the row says, because the policy asks for `published` or
 *     `outdated` as well as the link.
 *   - It stops working the moment it is revoked. A revoked link is a
 *     soft-deleted row, the same shape a revoked grant has.
 *
 * The token is never stored. The row holds its SHA-256, so a read of the
 * table does not hand anybody a working link, and the token itself is
 * returned once, when the link is created.
 *
 * How the token reaches a policy: the API hashes the token on the
 * request and sets `app.share_token_hash` transaction-locally, beside
 * `app.user_id`. `app_shared_article_ids()` reads that setting and
 * returns the articles the token names. It is `SECURITY DEFINER` and
 * owned by the migration role, so it reads `article_share_links` without
 * the caller's policies, which is what keeps the two policies that point
 * at each other (this table's owner check reads `articles`, and
 * `articles_select` reads this table) from recursing. The two helpers
 * that read a grant are built the same way.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS article_share_links (
      id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      article_id  uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
      token_hash  text NOT NULL UNIQUE,
      created_at  timestamptz NOT NULL DEFAULT now(),
      created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
      updated_at  timestamptz NOT NULL DEFAULT now(),
      updated_by  uuid REFERENCES users(id) ON DELETE SET NULL,
      deleted_at  timestamptz,
      deleted_by  uuid REFERENCES users(id) ON DELETE SET NULL
    )
  `);

  await knex.raw(`
    CREATE INDEX IF NOT EXISTS article_share_links_article
      ON article_share_links (article_id)
  `);

  await knex.raw(`ALTER TABLE article_share_links ENABLE ROW LEVEL SECURITY`);

  /**
   * Who may hand an article to somebody else, and see the links that
   * were made for it: the author of the article, and the curators.
   *
   * The author's half is a subquery over `articles`, which runs under
   * the caller's own policies, so an author can only name an article
   * they can read. They can, because `articles_select` admits an
   * article to the person who wrote it whatever its status.
   */
  const OWNER = `
    app_is_admin()
    OR EXISTS (
      SELECT 1 FROM users u
      WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
    )
    OR EXISTS (
      SELECT 1 FROM articles a
      WHERE a.id = article_share_links.article_id
        AND a.created_by = app_current_user_id()
    )
  `;

  await knex.raw(`
    CREATE POLICY article_share_links_select ON article_share_links FOR SELECT
      USING (${OWNER})
  `);

  await knex.raw(`
    CREATE POLICY article_share_links_insert ON article_share_links FOR INSERT
      WITH CHECK (app_can_write() AND (${OWNER}))
  `);

  /**
   * Revoking is an update: the row is stamped and kept, so the link that
   * was handed out is still on the record after it stops working.
   *
   * There is no delete policy. A link is revoked and never removed, and a
   * table with no delete policy is a table nobody can delete from.
   */
  await knex.raw(`
    CREATE POLICY article_share_links_update ON article_share_links FOR UPDATE
      USING (app_can_write() AND (${OWNER}))
      WITH CHECK (app_can_write() AND (${OWNER}))
  `);

  /**
   * The articles the request's share token names.
   *
   * An unset setting and an empty one both mean "no token": `nullif`
   * turns either into null, and a comparison against null matches
   * nothing, so a request without a link sees an empty array.
   */
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_shared_article_ids() RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT COALESCE(array_agg(article_id), '{}'::uuid[])
      FROM article_share_links
      WHERE token_hash = nullif(current_setting('app.share_token_hash', true), '')
        AND deleted_at IS NULL
    $$
  `);

  /**
   * The id of the link the request's token belongs to, so that a reveal
   * through a link can say which link it came through.
   */
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_current_share_link_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT id
      FROM article_share_links
      WHERE token_hash = nullif(current_setting('app.share_token_hash', true), '')
        AND deleted_at IS NULL
      LIMIT 1
    $$
  `);

  /**
   * `articles_select`, with the share link added.
   *
   * The link is the last arm inside the published-and-outdated branch, so
   * it opens exactly one article and nothing else: a draft and an
   * archived article stay where they were, and a reader who holds a link
   * to one article reads no other article they could not read before.
   */
  await knex.raw(`DROP POLICY IF EXISTS articles_select ON articles`);
  await knex.raw(`
    CREATE POLICY articles_select ON articles FOR SELECT
      USING (
        app_is_admin()
        OR EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
        OR created_by = app_current_user_id()
        OR (
          status = ANY (ARRAY['published'::article_status, 'outdated'::article_status])
          AND (
            (client_id IS NULL AND project_id IS NULL)
            OR client_id = ANY (app_granted_client_ids())
            OR project_id IN (
              SELECT p.id FROM projects p
              WHERE p.client_id = ANY (app_granted_client_ids())
            )
            OR id = ANY (app_shared_article_ids())
          )
        )
      )
  `);
};

exports.down = async function down(knex) {
  await knex.raw(`DROP POLICY IF EXISTS articles_select ON articles`);
  await knex.raw(`
    CREATE POLICY articles_select ON articles FOR SELECT
      USING (
        app_is_admin()
        OR EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
        OR created_by = app_current_user_id()
        OR (
          status = ANY (ARRAY['published'::article_status, 'outdated'::article_status])
          AND (
            (client_id IS NULL AND project_id IS NULL)
            OR client_id = ANY (app_granted_client_ids())
            OR project_id IN (
              SELECT p.id FROM projects p
              WHERE p.client_id = ANY (app_granted_client_ids())
            )
          )
        )
      )
  `);

  await knex.raw(`DROP FUNCTION IF EXISTS app_shared_article_ids()`);
  await knex.raw(`DROP FUNCTION IF EXISTS app_current_share_link_id()`);
  await knex.raw(`DROP TABLE IF EXISTS article_share_links`);
};
