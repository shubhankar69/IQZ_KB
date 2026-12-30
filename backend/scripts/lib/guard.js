/* eslint-disable no-console */
/**
 * The rules the scripts obey before they do anything.
 *
 * The scripts in this directory are the ones that create and remove rows,
 * that change a realm, and that sign in as real users. They are the
 * most likely of anything in the repository to be run against an
 * environment that is not a development one, and their output is the
 * most likely of anything in the repository to end up in a build log
 * that somebody else can read.
 *
 * So two rules, and they are here rather than in each script because a
 * rule that is written once is a rule that cannot be forgotten at one
 * call site:
 *
 *   - **A script refuses to run against a production environment.**
 *     Not because it cannot work there, but because it should not.
 *   - **A script prints summaries rather than contents.** An article
 *     body, a comment, a realm group list and an email address are all
 *     things a script used to print in full, and all of them are things
 *     that do not belong in a log somebody else may read.
 */

/**
 * The environments the scripts must not touch.
 */
const PRODUCTION_ENVIRONMENTS = new Set(['production', 'prod']);

/**
 * Whether an environment is one the scripts must not touch.
 */
function isProduction(env = process.env) {
  return PRODUCTION_ENVIRONMENTS.has(String(env.NODE_ENV || '').toLowerCase());
}

/**
 * Refuse to run against a production environment.
 *
 * The name of the script is in the message so that whoever ran it knows
 * which one refused.
 */
function assertNotProduction(scriptName) {
  if (!isProduction()) return;

  console.error(
    `Refusing to run ${scriptName}: NODE_ENV is "${process.env.NODE_ENV}".\n` +
      'These scripts create and remove rows and change a realm. They are for a ' +
      'development environment, and they are refused against a production one.',
  );

  process.exit(1);
}

/**
 * The characters that are not allowed in a printed value.
 */
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

/**
 * A value that is safe to print.
 *
 * The control characters become spaces and the value is cut to a length
 * a line can carry, so that a value that carries a newline cannot make
 * the output say something it does not.
 */
function redact(value, maxLength = 200) {
  const text = typeof value === 'string' ? value : String(value);
  const cleaned = text.replace(UNSAFE_CHARACTERS, ' ').replace(/\s+/g, ' ').trim();

  if (cleaned.length <= maxLength) return cleaned;

  return `${cleaned.slice(0, maxLength)}...`;
}

/**
 * The fields of a database error that must never be printed.
 *
 * `internalQuery` is the statement that failed, and `detail` and `hint`
 * are written by the server for a human reader and routinely quote the
 * row that caused the failure.
 */
const DATABASE_ERROR_FIELDS = [
  'internalQuery',
  'internalPosition',
  'detail',
  'hint',
  'position',
  'where',
  'schema',
  'table',
  'column',
  'data',
];

/**
 * An error, reduced to what may be printed.
 *
 * The code is the useful part: it says what the server refused and not
 * what it refused with. The message is kept because it names the
 * constraint or the table, and a build log a person cannot read is a
 * build log nobody reads.
 */
function describeError(error) {
  if (!(error instanceof Error)) {
    return { name: 'Error', message: redact(error) };
  }

  const described = {
    name: error.name,
    message: redact(error.message),
  };

  const code = error.code;
  if (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code)) described.code = code;
  if (typeof code === 'number') described.code = String(code);

  for (const field of DATABASE_ERROR_FIELDS) {
    delete described[field];
  }

  return described;
}

/**
 * A summary of a response body, rather than the body.
 *
 * The scripts want to say what came back, and what came back is often
 * an article, a comment or a list of users. A count is enough for a
 * script to make its point, and a count does not carry the content out
 * of the database and into a log.
 */
function summarize(body, keys = []) {
  if (body === null || body === undefined) return 'no body';

  if (Array.isArray(body)) return `${body.length} item(s)`;

  if (typeof body !== 'object') return redact(body);

  const parts = [];

  for (const key of keys) {
    if (!(key in body)) continue;

    const value = body[key];
    parts.push(
      `${key}: ${Array.isArray(value) ? `${value.length} item(s)` : redact(value, 80)}`,
    );
  }

  return parts.length > 0 ? parts.join(', ') : `object with ${Object.keys(body).length} key(s)`;
}

module.exports = {
  assertNotProduction,
  describeError,
  redact,
  summarize,
};
