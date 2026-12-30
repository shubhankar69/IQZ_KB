/**
 * The version scope, stored comma separated.
 *
 * The version scope is a list ("Spring Boot 3.2.x, Hibernate 6.4, Postgres
 * 15") and it is stored as one. Comma separated, because that is what a
 * person types into a text field, and it is what they expect to find in the
 * box when they come back to change it.
 *
 * It used to be stored with a middle dot, because that is how it was
 * *displayed*: the scope sits in a line of metadata set small, and a row of
 * commas is hard to read at that size. The dot was the display form leaking
 * into the storage, and it cost the editor: the field showed "Spring Boot
 * 3.2.x · Hibernate 6.4" to somebody who was about to edit it, which is not
 * a list they could add to.
 *
 * So the two are separated: the stored form is comma separated, and the
 * display form is the dot. The existing rows are rewritten to match, and
 * the API normalises every write from now on.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  /**
   * The middle dot is the only separator in use, and it is always
   * surrounded by a space. Replacing that exact string with a comma and
   * a space leaves the parts exactly as they were.
   *
   * The `where` keeps the statement honest about what it touches: a
   * table with no dot-separated scopes is not rewritten at all.
   */
  await knex.raw(`
    UPDATE articles
       SET version_scope = replace(version_scope, ' · ', ', ')
     WHERE version_scope LIKE '% · %'
  `);
};

exports.down = async function down(knex) {
  await knex.raw(`
    UPDATE articles
       SET version_scope = replace(version_scope, ', ', ' · ')
     WHERE version_scope LIKE '%, %'
  `);
};
