/**
 * The client and project catalogue is open.
 *
 * Migration 006 removed the `scope` column, which was the audience
 * dimension of an article: one client's articles would not surface in
 * another client's search results. The reason it went is written down
 * there and repeated in the architecture document: IQZ developers already
 * hold every client's code, so gating the knowledge base on client
 * access added friction without adding protection.
 *
 * That migration opened `articles_select`. It left `clients_select` and
 * `projects_select` scoped to the grants, and that left the two halves
 * of the system disagreeing with each other.
 *
 * A published article is visible to every signed-in developer. Its
 * `client_id` and `project_id` travel with it in every summary the API
 * returns. So the reader can already see which client an article belongs
 * to, and can already read the article itself. What the grant decided
 * was whether the reader could also see the row that names the client,
 * which is the one thing the open article does not carry.
 *
 * The result was a search that could not describe its own results. The
 * facet panel counts over exactly the set that matched, and the client
 * facet was built by joining that set through the `clients` table, so a
 * client the reader had no grant for took its articles out of the facet
 * with it. On the development database, a developer who could read 1,108
 * published articles across twelve clients was shown a facet for one of
 * them, and the browse tree accounted for 355 of the 1,108.
 *
 * The same disagreement reached the browse tree, which lists clients and
 * projects and counts the articles under each: a client the reader could
 * not see was a client whose articles they could not find in the tree,
 * even though the search had just shown them the articles.
 *
 * So the catalogue is opened here, to the same rule the articles are
 * held to: a live row is visible to every signed-in developer. What the
 * grant still decides is what it was always really for, which is the
 * write side: `projects_insert`, `projects_update` and `projects_delete`
 * are still scoped to the grants, so a grant says "you may create and
 * edit the projects of this client", and the reconciliation from the
 * identity provider's groups is untouched.
 *
 * The soft delete stays where migration 018 put it, in the application:
 * a deleted row is filtered by the reads, and the policy says who may
 * see a row rather than whether it is still there.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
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
};

exports.down = async function down(knex) {
  await knex.raw(`DROP POLICY IF EXISTS clients_select ON clients`);
  await knex.raw(`
    CREATE POLICY clients_select ON clients FOR SELECT
      USING (
        app_is_admin()
        OR id = ANY (app_granted_client_ids())
      )
  `);

  await knex.raw(`DROP POLICY IF EXISTS projects_select ON projects`);
  await knex.raw(`
    CREATE POLICY projects_select ON projects FOR SELECT
      USING (
        app_is_admin()
        OR client_id = ANY (app_granted_client_ids())
      )
  `);
};
