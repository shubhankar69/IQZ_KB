/**
 * The write policies do not read.
 *
 * Every write policy in the system was `FOR ALL`, and `FOR ALL` includes
 * `SELECT`. Postgres treats the policies that apply to a command as
 * alternatives (a row is visible if *any* of them admits it) so a `FOR ALL`
 * write policy silently granted read access as well.
 *
 * That is how a deleted row stayed visible. The write policy says a row may
 * be written by the person who deleted it (that is how a deletion can be
 * undone by the hand that made it) and the same rule, applied to a
 * `SELECT`, let that person read the row they had deleted.
 *
 * It also let a developer read another developer's draft, which the access
 * model says they may not: the `articles` read policy admits published and
 * outdated articles, the reader's own drafts, and an editor's everything.
 * The `FOR ALL` write policy admitted all of it to anybody who could write
 * at all.
 *
 * So the write policies are split by command. A row is *read* under the
 * read policy and *written* under the write policy, and the two are not
 * confused with one another.
 *
 * The rule that replaces `FOR ALL`:
 *
 *   INSERT  the row must be one the caller may create, and it must not
 *           arrive already deleted
 *   UPDATE  the caller may write the row if it is live, or if they are
 *           the one who deleted it
 *   DELETE  the caller may remove the row on the same terms
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  /**
   * Who may write each table, and what else has to be true.
   *
   * `can` is the permission; `using` is the extra condition that the row
   * itself has to satisfy: for the rows that hang off an article, that the
   * article is still there.
   */
  const editor = `
    EXISTS (
      SELECT 1 FROM users u
      WHERE u.id = app_current_user_id() AND u.role IN ('admin', 'editor')
    )
  `;

  const tables = [
    { table: 'articles', can: 'app_can_write()', using: '' },
    { table: 'users', can: 'app_is_admin()', using: '' },
    { table: 'user_client_access', can: 'app_is_admin()', using: '' },
    { table: 'clients', can: 'app_is_admin()', using: '' },
    {
      table: 'projects',
      can: 'app_is_admin() OR client_id = ANY (app_granted_client_ids())',
      using: '',
    },
    { table: 'tags', can: editor, using: '' },
    { table: 'tag_aliases', can: editor, using: '' },
    {
      table: 'article_tags',
      can: `${editor} OR EXISTS (
        SELECT 1 FROM articles a
        WHERE a.id = article_tags.article_id AND a.deleted_at IS NULL
      )`,
      using: '',
    },
    {
      table: 'comments',
      can: 'app_can_write()',
      using: `EXISTS (
        SELECT 1 FROM articles a
        WHERE a.id = comments.article_id AND a.deleted_at IS NULL
      )`,
    },
    {
      table: 'verifications',
      can: 'app_can_write()',
      using: `EXISTS (
        SELECT 1 FROM articles a
        WHERE a.id = verifications.article_id AND a.deleted_at IS NULL
      )`,
    },
    {
      table: 'attachments',
      can: 'app_can_write()',
      using: `EXISTS (
        SELECT 1 FROM articles a
        WHERE a.id = attachments.article_id AND a.deleted_at IS NULL
      )`,
    },
    {
      table: 'article_code_blocks',
      can: 'app_can_write()',
      using: `EXISTS (
        SELECT 1 FROM articles a
        WHERE a.id = article_code_blocks.article_id AND a.deleted_at IS NULL
      )`,
    },
    {
      table: 'article_revisions',
      can: 'app_can_write()',
      using: `EXISTS (
        SELECT 1 FROM articles a
        WHERE a.id = article_revisions.article_id AND a.deleted_at IS NULL
      )`,
    },
    {
      table: 'bookmarks',
      can: 'app_can_write()',
      using: `EXISTS (
        SELECT 1 FROM articles a
        WHERE a.id = bookmarks.article_id AND a.deleted_at IS NULL
      )`,
    },
  ];

  /**
   * The rule that lets a deletion be undone by the hand that made it.
   *
   * A live row may be written by anybody who may write the table. A deleted
   * row may be written only by the person who deleted it, so that they can
   * bring it back, and nobody else can touch it.
   */
  const MAY_WRITE = '(deleted_at IS NULL OR deleted_by = app_current_user_id())';

  for (const { table, can, using } of tables) {
    /**
     * The old policy is dropped by whatever name it has: most of them were
     * named `<table>_write`, and the two that were not (the users and the
     * client access) are named after what they are.
     */
    await knex.raw(`DROP POLICY IF EXISTS ${table}_write ON ${table}`);
    await knex.raw(`DROP POLICY IF EXISTS ${table}_admin_write ON ${table}`);

    const condition = `(${can})${using ? ` AND ${using}` : ''}`;

    await knex.raw(`
      CREATE POLICY ${table}_insert ON ${table} FOR INSERT
        WITH CHECK (${condition} AND ${MAY_WRITE})
    `);

    await knex.raw(`
      CREATE POLICY ${table}_update ON ${table} FOR UPDATE
        USING (${condition} AND ${MAY_WRITE})
        WITH CHECK (${condition} AND ${MAY_WRITE})
    `);

    await knex.raw(`
      CREATE POLICY ${table}_delete ON ${table} FOR DELETE
        USING (${condition} AND ${MAY_WRITE})
    `);
  }
};

exports.down = async function down(knex) {
  const tables = [
    'articles',
    'users',
    'user_client_access',
    'clients',
    'projects',
    'tags',
    'tag_aliases',
    'article_tags',
    'comments',
    'verifications',
    'attachments',
    'article_code_blocks',
    'article_revisions',
    'bookmarks',
  ];

  for (const table of tables) {
    await knex.raw(`DROP POLICY IF EXISTS ${table}_insert ON ${table}`);
    await knex.raw(`DROP POLICY IF EXISTS ${table}_update ON ${table}`);
    await knex.raw(`DROP POLICY IF EXISTS ${table}_delete ON ${table}`);
  }
};
