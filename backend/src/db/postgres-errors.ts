/**
 * Reading the codes Postgres reports its errors with.
 *
 * The driver hands back the SQLSTATE as a code on the error, not as a
 * sentence that says what happened. A service that wants to answer a
 * reader in words has to ask for the code first.
 */

/**
 * Whether the database refused a row because it duplicates another.
 *
 * 23505 is `unique_violation`. It arrives when a slug, or any other
 * column with a unique index, is already taken: a reader's mistake
 * rather than a fault in the server, and worth saying so in words.
 */
export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '23505'
  );
}

/**
 * Whether the database refused the row because the caller may not write it.
 *
 * 42501 is `insufficient_privilege`. It arrives when a Row Level Security
 * policy refuses the write, which is the backstop doing its job: the
 * caller asked for something the policies say they may not do.
 *
 * It is an authorization decision and not a fault in the server, so it is
 * answered with a 403 rather than a 500. Left as a 500 it told the caller
 * the server was broken when the server was working exactly as designed.
 */
export function isInsufficientPrivilege(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '42501'
  );
}
