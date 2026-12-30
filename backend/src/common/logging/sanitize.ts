/**
 * Making a value safe to put in a log.
 *
 * A log line is read twice: by a person reading a terminal, and by a
 * machine reading a file. Neither of them can be trusted with a value
 * that carries a newline, and neither of them wants a value that carries
 * a stack trace or a SQL statement.
 *
 * So there is one place where a value is made safe, and everything that
 * writes to the log goes through it. A value that is not sanitised on
 * its way in is a value that can forge a log line, and a forged log
 * line is worse than no log line at all: it is evidence that somebody
 * chose.
 */

/**
 * The characters that are not allowed to reach a log line.
 *
 * The control characters are the ones that move the cursor, end the line
 * or start a new one. The zero-width and bidirectional characters are the
 * ones that make a line read differently from what it says. Both are
 * removed rather than escaped, because a log line is not a document and
 * an escape sequence in it is noise.
 */
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * How long one value is allowed to be in a log line.
 *
 * A log line is a line. A value that is longer than this is a value that
 * has found a way around the log, and it is truncated rather than
 * dropped so that the fact that it happened is still on the record.
 */
const MAX_LOG_VALUE_LENGTH = 500;

/**
 * A value that is safe to write to a log.
 *
 * The control characters become spaces, the runs of whitespace become one
 * space, and the result is cut to a length a log line can carry.
 */
export function sanitizeLogText(value: string, maxLength: number = MAX_LOG_VALUE_LENGTH): string {
  const cleaned = value.replace(UNSAFE_CHARACTERS, ' ').replace(/\s+/g, ' ').trim();

  if (cleaned.length <= maxLength) return cleaned;

  return `${cleaned.slice(0, maxLength)}...`;
}

/**
 * The fields of a database error that must never reach a log.
 *
 * `internalQuery` is the statement that failed, which is the SQL text
 * itself. `detail` and `hint` are written by the server for a human
 * reader and routinely quote the row that caused the failure. `position`
 * and `where` say where in the statement the problem was, which is a map
 * of the schema. None of it belongs in a log that a wider group of people
 * can read.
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
] as const;

/**
 * An error, reduced to what may be written about it.
 */
interface LoggableError {
  /** The class of the error, for example `DatabaseError`. */
  name: string;
  /** The message, sanitised and cut to a length a log line can carry. */
  message: string;
  /** The code, when the error carries one. A database code is a number. */
  code?: string;
  /** The stack, when it is wanted and when it is safe to have. */
  stack?: string;
}

/**
 * An error, reduced to what may be written about it.
 *
 * The stack is left out unless it is asked for, because it says where
 * the application is installed and that is not a thing every reader of
 * the log should know. A production deployment does not ask for it.
 */
export function describeError(
  error: unknown,
  options: { includeStack?: boolean } = {},
): LoggableError {
  if (!(error instanceof Error)) {
    return { name: 'Error', message: sanitizeLogText(String(error)) };
  }

  const described: LoggableError = {
    name: error.name,
    message: sanitizeLogText(error.message),
  };

  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(code)) {
    described.code = code;
  }

  if (options.includeStack && typeof error.stack === 'string') {
    described.stack = error.stack;
  }

  return described;
}

/**
 * A database error, reduced to what may be written about it.
 *
 * The code is the useful part: `23505` says the row was a duplicate and
 * `23503` says the row was referenced by another one, and both are
 * enough to tell what happened without the statement that failed. The
 * message is kept because a message names the constraint or the table
 * and a log a support engineer cannot read is a log nobody reads, but it
 * is cut short and stripped of the fields that carry the statement.
 */
export function describeDatabaseError(
  error: unknown,
  options: { includeStack?: boolean } = {},
): LoggableError {
  const described = describeError(error, options);

  if (!(error instanceof Error)) return described;

  const code = (error as { code?: unknown }).code;
  if (typeof code === 'number') {
    described.code = String(code);
  }

  const dropped = described as unknown as Record<string, unknown>;

  for (const field of DATABASE_ERROR_FIELDS) {
    delete dropped[field];
  }

  return described;
}
