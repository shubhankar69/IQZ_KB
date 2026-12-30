/**
 * Reading other people's display names.
 *
 * The `users` table is protected by Row Level Security: a signed-in
 * developer can read their own row, and an administrator can read every
 * row. That is deliberate: the table holds the email address, the Keycloak
 * subject and the role, none of which is everybody's business.
 *
 * But an article carries an author and a comment carries a writer, and both
 * have to show a *name* to everyone who reads them. Joining `users` inside
 * a user transaction to fetch that name therefore does not return a missing
 * name: it returns a missing *row*, because the join is subject to the same
 * policy. The result is a list of comments that silently contains only the
 * reader's own, and articles attributed to nobody.
 *
 * The fix is a `SECURITY DEFINER` helper, the same mechanism the policies
 * already use to read what they need to read. It exposes the display name
 * and nothing else: the email address, the Keycloak subject and the role
 * stay behind the policies. A display name is what the article list and
 * the comment thread already show, so publishing it is not a new disclosure.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION app_display_names(ids uuid[])
    RETURNS TABLE (id uuid, display_name text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
      SELECT u.id, u.display_name
      FROM users u
      WHERE u.id = ANY(ids)
    $$
  `);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`DROP FUNCTION IF EXISTS app_display_names(uuid[])`);
};
