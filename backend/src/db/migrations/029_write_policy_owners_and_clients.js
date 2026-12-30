/**
 * The write policies say who owns a row.
 *
 * Three things happen here, and none of them is a change to the product's
 * rules. Each one is a policy that was written down in one migration and
 * never took effect in the databases that already existed.
 *
 * 1. The `clients` write policies.
 *
 *    Migration 017 declares them admin-only, and this file re-creates them
 *    as admin-only. The reason a new migration is needed at all is that
 *    017 was edited in place after it had already been applied, so every
 *    database provisioned before that edit still carries the older, open
 *    policies: `clients_insert` with `WITH CHECK (true)`, `clients_update`
 *    with `USING (true)`, and no `clients_delete` at all. A migration that
 *    has already run does not run again, so the file cannot fix it. This
 *    one can, because it is new.
 *
 * 2. The `attachments` write policies.
 *
 *    An attachment belonged to whoever uploaded it, but neither the
 *    service nor the policy said so, and the article read policy admits
 *    any published article to any signed-in user. So a user with no grant
 *    on a client could overwrite another user's extracted text and delete
 *    their file. The rule is now written where it belongs: the uploader
 *    may write their own attachment, and an administrator may write any.
 *
 *    Article deletion removes an article's attachments, and the person
 *    deleting an article is not always the person who uploaded its files.
 *    That path therefore goes through a `SECURITY DEFINER` helper, the
 *    same mechanism the slug check and the retention sweeps already use.
 *
 * 3. Three policies that no migration created under the name any other
 *    migration drops.
 *
 *    A policy is dropped by name, and the names had drifted: the read
 *    policies for `user_client_access` and `article_impressions` exist
 *    twice, once from an earlier migration under a name that nothing
 *    drops. Postgres treats the policies that apply to a command as
 *    alternatives, so the stricter of the two was being defeated by the
 *    looser one. All three are dropped here.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  /**
   * The rule that lets a deletion be undone by the hand that made it.
   *
   * A live row may be written by anybody who may write the table. A
   * deleted row may be written only by the person who deleted it, so that
   * they can bring it back, and nobody else can touch it.
   *
   * The same constant as migration 017, repeated here because that
   * migration is not being re-run.
   */
  const MAY_WRITE = '(deleted_at IS NULL OR deleted_by = app_current_user_id())';

  // ---------------------------------------------------------------------
  // 1. The clients write policies.
  // ---------------------------------------------------------------------

  await knex.raw(`DROP POLICY IF EXISTS clients_insert ON clients`);
  await knex.raw(`DROP POLICY IF EXISTS clients_update ON clients`);
  await knex.raw(`DROP POLICY IF EXISTS clients_delete ON clients`);

  await knex.raw(`
    CREATE POLICY clients_insert ON clients FOR INSERT
      WITH CHECK ((app_is_admin()) AND ${MAY_WRITE})
  `);

  await knex.raw(`
    CREATE POLICY clients_update ON clients FOR UPDATE
      USING ((app_is_admin()) AND ${MAY_WRITE})
      WITH CHECK ((app_is_admin()) AND ${MAY_WRITE})
  `);

  await knex.raw(`
    CREATE POLICY clients_delete ON clients FOR DELETE
      USING ((app_is_admin()) AND ${MAY_WRITE})
  `);

  // ---------------------------------------------------------------------
  // 2. The attachments write policies.
  // ---------------------------------------------------------------------

  /**
   * Who owns an attachment.
   *
   * The uploader owns it, and an administrator may write any row. The
   * rest of the rule is the one the other tables use: the article the
   * file hangs off has to be there.
   */
  const OWNER = '(created_by = app_current_user_id() OR app_is_admin())';

  const ATTACHMENT_EXISTS = `EXISTS (
    SELECT 1 FROM articles a
    WHERE a.id = attachments.article_id AND a.deleted_at IS NULL
  )`;

  const attachmentCondition = `(app_can_write()) AND ${OWNER} AND ${ATTACHMENT_EXISTS}`;

  await knex.raw(`DROP POLICY IF EXISTS attachments_insert ON attachments`);
  await knex.raw(`DROP POLICY IF EXISTS attachments_update ON attachments`);
  await knex.raw(`DROP POLICY IF EXISTS attachments_delete ON attachments`);

  await knex.raw(`
    CREATE POLICY attachments_insert ON attachments FOR INSERT
      WITH CHECK (${attachmentCondition} AND ${MAY_WRITE})
  `);

  await knex.raw(`
    CREATE POLICY attachments_update ON attachments FOR UPDATE
      USING (${attachmentCondition} AND ${MAY_WRITE})
      WITH CHECK (${attachmentCondition} AND ${MAY_WRITE})
  `);

  await knex.raw(`
    CREATE POLICY attachments_delete ON attachments FOR DELETE
      USING (${attachmentCondition} AND ${MAY_WRITE})
  `);

  /**
   * Remove an article's attachments when the article is removed.
   *
   * The person removing the article is not always the person who uploaded
   * its files, so this cannot be an ordinary write: it is a helper that
   * reads what it needs and writes only the rows of the one article it is
   * given. It is the same mechanism as `app_slug_is_taken` and the
   * retention sweeps.
   */
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_soft_delete_attachments(target_article uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
      affected integer;
    BEGIN
      UPDATE attachments a
         SET deleted_at = now(),
             deleted_by = app_current_user_id(),
             updated_at = now(),
             updated_by = app_current_user_id()
       WHERE a.article_id = target_article
         AND a.deleted_at IS NULL;

      GET DIAGNOSTICS affected = ROW_COUNT;
      RETURN affected;
    END;
    $$
  `);

  // ---------------------------------------------------------------------
  // 3. The policies that nothing dropped.
  // ---------------------------------------------------------------------

  await knex.raw(`DROP POLICY IF EXISTS client_access_admin_write ON user_client_access`);
  await knex.raw(`DROP POLICY IF EXISTS client_access_select ON user_client_access`);
  await knex.raw(`DROP POLICY IF EXISTS impressions_select ON article_impressions`);
};

exports.down = async function down(knex) {
  const MAY_WRITE = '(deleted_at IS NULL OR deleted_by = app_current_user_id())';

  await knex.raw(`DROP POLICY IF EXISTS clients_insert ON clients`);
  await knex.raw(`DROP POLICY IF EXISTS clients_update ON clients`);
  await knex.raw(`DROP POLICY IF EXISTS clients_delete ON clients`);

  await knex.raw(`
    CREATE POLICY clients_insert ON clients FOR INSERT
      WITH CHECK ((app_is_admin()) AND ${MAY_WRITE})
  `);
  await knex.raw(`
    CREATE POLICY clients_update ON clients FOR UPDATE
      USING ((app_is_admin()) AND ${MAY_WRITE})
      WITH CHECK ((app_is_admin()) AND ${MAY_WRITE})
  `);
  await knex.raw(`
    CREATE POLICY clients_delete ON clients FOR DELETE
      USING ((app_is_admin()) AND ${MAY_WRITE})
  `);

  const OWNER = '(created_by = app_current_user_id() OR app_is_admin())';
  const ATTACHMENT_EXISTS = `EXISTS (
    SELECT 1 FROM articles a
    WHERE a.id = attachments.article_id AND a.deleted_at IS NULL
  )`;
  const attachmentCondition = `(app_can_write()) AND ${OWNER} AND ${ATTACHMENT_EXISTS}`;

  await knex.raw(`DROP POLICY IF EXISTS attachments_insert ON attachments`);
  await knex.raw(`DROP POLICY IF EXISTS attachments_update ON attachments`);
  await knex.raw(`DROP POLICY IF EXISTS attachments_delete ON attachments`);

  await knex.raw(`
    CREATE POLICY attachments_insert ON attachments FOR INSERT
      WITH CHECK (${attachmentCondition} AND ${MAY_WRITE})
  `);
  await knex.raw(`
    CREATE POLICY attachments_update ON attachments FOR UPDATE
      USING (${attachmentCondition} AND ${MAY_WRITE})
      WITH CHECK (${attachmentCondition} AND ${MAY_WRITE})
  `);
  await knex.raw(`
    CREATE POLICY attachments_delete ON attachments FOR DELETE
      USING (${attachmentCondition} AND ${MAY_WRITE})
  `);

  await knex.raw(`DROP FUNCTION IF EXISTS app_soft_delete_attachments(uuid)`);

  await knex.raw(`
    CREATE POLICY client_access_admin_write ON user_client_access FOR ALL
      USING (app_is_admin() AND ${MAY_WRITE})
      WITH CHECK (app_is_admin() AND ${MAY_WRITE})
  `);
  await knex.raw(`
    CREATE POLICY client_access_select ON user_client_access FOR SELECT
      USING ((deleted_at IS NULL) AND ((user_id = app_current_user_id()) OR app_is_admin()))
  `);
  await knex.raw(`
    CREATE POLICY impressions_select ON article_impressions FOR SELECT
      USING ((deleted_at IS NULL) AND (EXISTS (
        SELECT 1 FROM articles a
        WHERE (a.id = article_impressions.article_id) AND (a.deleted_at IS NULL)
      )))
  `);
};
