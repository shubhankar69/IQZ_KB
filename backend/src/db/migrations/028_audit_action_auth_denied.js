/**
 * The refusal action is renamed.
 *
 * The security actions were split across two prefixes: `auth` for the
 * ones that answer "who are you" and `authz` for the one that answers
 * "what may you do". The split was there to keep the two questions
 * apart, but it left the vocabulary with a prefix that appears once and
 * a second prefix that appears nowhere else, which reads as two schemes
 * rather than one.
 *
 * So the refusal is `auth.denied`, and the vocabulary is one prefix for
 * the security actions: a sign-in, a sign-out and a refusal.
 *
 * The rows already in the table are rewritten, because a row that says
 * `authz.denied` is a row that the console's filter would no longer
 * find: the action is the name of the evidence, and evidence under an
 * old name is evidence nobody can ask for.
 *
 * The rewrite is allowed by the append-only trigger, which lets the
 * migration role through, and it touches nothing else: the actor, the
 * entity, the metadata and the time are all as they were.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`UPDATE audit_log SET action = 'auth.denied' WHERE action = 'authz.denied'`);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`UPDATE audit_log SET action = 'authz.denied' WHERE action = 'auth.denied'`);
};
