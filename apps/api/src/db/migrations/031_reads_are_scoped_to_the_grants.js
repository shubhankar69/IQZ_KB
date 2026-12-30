/**
 * Reads are scoped to the grants again.
 *
 * Migration 006 opened `articles_select` and migration 030 opened
 * `clients_select` and `projects_select`. The reasoning was that IQZ
 * developers already hold every client's code, so a grant added friction
 * without adding protection.
 *
 * On the development database the reasoning did not match the grants.
 * `dev@iqz.test` held one live grant, Acme Corporation, and could read
 * 1,079 published articles across twelve clients, the names of all twelve
 * clients, and all 25 of their projects. The grants were the only thing
 * that said otherwise, and nothing read them.
 *
 * So a grant goes back to meaning what the table it lives in says it
 * means: the clients a user may read. The catalogue is scoped with the
 * articles, because the two have to agree with each other. Migration 030
 * argued that a reader who can open an article can see which client it
 * came from, so the row that names the client cannot be hidden from that
 * reader. The argument holds in both directions: a reader who cannot read
 * a client's articles has no use for the client's name.
 *
 * What the three policies say:
 *
 *   clients_select   an administrator or an editor sees every client,
 *                    everybody else sees the clients they are granted.
 *   projects_select  the same, by the client the project belongs to.
 *   articles_select  an administrator or an editor sees every article, an
 *                    author sees their own, and everybody else sees the
 *                    published and outdated articles of the clients they
 *                    are granted, plus the articles that belong to no
 *                    client at all.
 *
 * Curators keep the whole corpus, and the catalogue that goes with it. An
 * editor already reads every article (migration 006 left that alone, and
 * it stays), so an editor who could not read the client rows would be back
 * in the state migration 030 was written to fix: a search facet and a
 * browse tree describing a smaller corpus than the reader can see.
 *
 * An article that belongs to no client needs no grant, because there is no
 * client to be granted. These are the cross-client articles, the ones the
 * `general` scope used to hold before migration 006 removed the column.
 *
 * The write policies are not touched. They were not the problem: an article
 * update or delete goes through a read first, so a write against an
 * article the caller cannot read is already a 404, and the `projects`
 * writes were scoped to the grants all along. What a caller can still do
 * is file a new article under a client they cannot see; the author of an
 * article may always read it.
 *
 * A revoked grant grants nothing: `app_granted_client_ids()` has ignored a
 * soft-deleted row since migration 016, and this migration relies on that
 * rather than repeating it.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`DROP POLICY IF EXISTS clients_select ON clients`);
  await knex.raw(`
    CREATE POLICY clients_select ON clients FOR SELECT
      USING (
        app_is_admin()
        OR EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
        OR id = ANY (app_granted_client_ids())
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS projects_select ON projects`);
  await knex.raw(`
    CREATE POLICY projects_select ON projects FOR SELECT
      USING (
        app_is_admin()
        OR EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
        OR client_id = ANY (app_granted_client_ids())
      )
  `);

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
};

exports.down = async function down(knex) {
  await knex.raw(`DROP POLICY IF EXISTS clients_select ON clients`);
  await knex.raw(`
    CREATE POLICY clients_select ON clients FOR SELECT
      USING (true)
  `);

  await knex.raw(`DROP POLICY IF EXISTS projects_select ON projects`);
  await knex.raw(`
    CREATE POLICY projects_select ON projects FOR SELECT
      USING (true)
  `);

  await knex.raw(`DROP POLICY IF EXISTS articles_select ON articles`);
  await knex.raw(`
    CREATE POLICY articles_select ON articles FOR SELECT
      USING (
        app_is_admin()
        OR status = ANY (ARRAY['published'::article_status, 'outdated'::article_status])
        OR created_by = app_current_user_id()
        OR EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      )
  `);
};
