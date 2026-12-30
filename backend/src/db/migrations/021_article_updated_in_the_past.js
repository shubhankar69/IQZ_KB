/**
 * The seeded articles stop being updated in the future.
 *
 * The performance seed gave every article an "updated" date of up to 45 days
 * after it was written, without checking that the article had been alive that
 * long. Thirty of them ended up carrying a date ahead of today (the furthest
 * five weeks ahead) and the page said "updated just now" about them, because
 * a date in the future is less than a minute away as far as the formatter is
 * concerned.
 *
 * The dates are pulled back to the day the article was written, which is the
 * truth of it: the seed meant to say "this article was revised some days
 * after it was written", and for these thirty the revision has not happened
 * yet, so the article has not been revised since it was written. The seed no
 * longer writes dates like this, so a fresh install does not need this.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(
    `UPDATE articles SET updated_at = created_at WHERE updated_at > now()`,
  );
};

exports.down = async function down(knex) {
  // The future dates are not recoverable: they were never real.
};
