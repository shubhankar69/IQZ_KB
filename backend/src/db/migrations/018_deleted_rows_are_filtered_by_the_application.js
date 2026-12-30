/**
 * Deleted rows are filtered by the application, not by the policies.
 *
 * Migration 015 hid a deleted row by putting `deleted_at IS NULL` in the
 * read policy. Postgres will not allow that: since version 15, the new row
 * of an `UPDATE` has to satisfy the read policies as well, so a row cannot
 * be updated into a state the read policy hides. The soft delete (which is
 * exactly such an update) was rejected by the database with "new row
 * violates row-level security policy".
 *
 * So the hiding moves to the application, where the reads are: every
 * read asks for the rows that are still there. The policies go back to
 * saying who may see a row and who may write one, which is what they are
 * for.
 *
 * The write policies keep the rule that a deletion can be undone by the
 * hand that made it: a live row may be written by anybody who may write
 * the table, and a deleted row only by the person who deleted it.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  const selects = [
    {
      table: 'articles',
      qual: `
        app_is_admin()
        OR status = ANY (ARRAY['published'::article_status, 'outdated'::article_status])
        OR created_by = app_current_user_id()
        OR EXISTS (
          SELECT 1 FROM users u
          WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
        )
      `,
    },
    {
      table: 'users',
      qual: 'id = app_current_user_id() OR app_is_admin()',
    },
    {
      table: 'user_client_access',
      qual: 'user_id = app_current_user_id() OR app_is_admin()',
    },
    {
      table: 'clients',
      qual: 'app_is_admin() OR id = ANY (app_granted_client_ids())',
    },
    {
      table: 'projects',
      qual: 'app_is_admin() OR client_id = ANY (app_granted_client_ids())',
    },
    { table: 'tags', qual: 'true' },
    { table: 'tag_aliases', qual: 'true' },
    { table: 'article_tags', qual: 'true' },
    {
      table: 'comments',
      qual: `
        EXISTS (
          SELECT 1 FROM articles a
          WHERE a.id = comments.article_id
        )
      `,
    },
    {
      table: 'verifications',
      qual: `
        EXISTS (
          SELECT 1 FROM articles a
          WHERE a.id = verifications.article_id
        )
      `,
    },
    {
      table: 'attachments',
      qual: `
        EXISTS (
          SELECT 1 FROM articles a
          WHERE a.id = attachments.article_id
        )
      `,
    },
    {
      table: 'article_code_blocks',
      qual: `
        EXISTS (
          SELECT 1 FROM articles a
          WHERE a.id = article_code_blocks.article_id
        )
      `,
    },
    {
      table: 'article_revisions',
      qual: `
        EXISTS (
          SELECT 1 FROM articles a
          WHERE a.id = article_revisions.article_id
        )
      `,
    },
    {
      table: 'bookmarks',
      qual: `
        EXISTS (
          SELECT 1 FROM articles a
          WHERE a.id = bookmarks.article_id
        )
      `,
    },
    {
      table: 'search_queries',
      qual: 'created_by = app_current_user_id() OR app_is_admin()',
    },
    {
      table: 'article_impressions',
      qual: `
        EXISTS (
          SELECT 1 FROM articles a
          WHERE a.id = article_impressions.article_id
        )
      `,
    },
  ];

  for (const { table, qual } of selects) {
    await knex.raw(`DROP POLICY IF EXISTS ${table}_select ON ${table}`);
    await knex.raw(`
      CREATE POLICY ${table}_select ON ${table} FOR SELECT
        USING (${qual})
    `);
  }
};

exports.down = async function down(knex) {
  // The policies that hid deleted rows are recreated by 015.
};
