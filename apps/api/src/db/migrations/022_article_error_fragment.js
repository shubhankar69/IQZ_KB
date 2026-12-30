/**
 * The error fragment.
 *
 * The informative line of an error signature: the one that names the
 * exception and says what went wrong.
 *
 * The fingerprint already says which error an article is about, but only
 * when the exception and the top three frames match exactly. Two
 * projects that hit the same null claim in different services have the
 * same error and different fingerprints, because the frames name a
 * different class. What they have in common is the line that says what
 * went wrong, and that line is what the fragment is.
 *
 * So the fragment is what the related list matches on when the
 * fingerprint does not match: the same failure, seen from another
 * project. It is a generated column rather than a column the application
 * writes, so there is one rule for it rather than two that can drift
 * apart, and so the existing articles are filled in without a backfill
 * script that has to agree with the application.
 *
 * The rule is the one the API already applies when it reads an error out
 * of a pasted stack trace: the first line that names an exception, and
 * failing that the first line of all.
 */

/**
 * The pattern that finds the line.
 *
 * It is the API's own exception pattern, written out for the database:
 * an optional dotted prefix, then a name that starts with a capital and
 * ends in Exception, Error or Fault, with a word boundary at each end.
 *
 * The boundary is written `\y` rather than `\b`, because in the
 * database's flavour of regular expressions `\b` is a backspace and `\y`
 * is the word boundary.
 *
 * The line around it is matched rather than the name, because the line is
 * what is wanted: "NullPointerException: Cannot invoke List.get(int)"
 * says more than the name does.
 *
 * The `n` flag makes the pattern work one line at a time, so the first
 * line that names an exception is found rather than the first match
 * anywhere in the text.
 *
 * It is written without any non-capturing groups on purpose: a question
 * mark is a placeholder to knex, and every one of them would have to be
 * escaped. The capture groups cost nothing here.
 */
const EXCEPTION_LINE_PATTERN =
  '(^.*\\y((([A-Za-z_][A-Za-z0-9_$]*\\.)*)([A-Z][A-Za-z0-9_$]*(Exception|Error|Fault)))\\y.*$)';

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(
    'ALTER TABLE articles ADD COLUMN error_fragment text GENERATED ALWAYS AS (' +
      'COALESCE(' +
      `(regexp_match(error_signature, '${EXCEPTION_LINE_PATTERN}', 'n'))[1],` +
      "NULLIF(split_part(btrim(error_signature), E'\\n', 1), '')," +
      "''" +
      ')) STORED',
  );

  /**
   * The trigram index.
   *
   * The related list matches fragments by trigram, and a trigram match
   * over a whole corpus is a scan unless there is an index to narrow it
   * down first. This is the same kind of index the title and the error
   * signature already have.
   */
  await knex.raw(
    'CREATE INDEX articles_fragment_trgm_idx ON articles USING gin (error_fragment gin_trgm_ops)',
  );
};

exports.down = async function down(knex) {
  await knex.raw('DROP INDEX IF EXISTS articles_fragment_trgm_idx');
  await knex.raw('ALTER TABLE articles DROP COLUMN IF EXISTS error_fragment');
};
