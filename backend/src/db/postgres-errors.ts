import { Prisma } from '@prisma/client';

/**
 * Reading the codes Postgres reports its errors with.
 *
 * The driver hands back the SQLSTATE as a code on the error, not as a
 * sentence that says what happened. A service that wants to answer a
 * reader in words has to ask for the code first.
 *
 * Where the code is depends on how the statement was sent.
 *
 *   * A statement Prisma wrote itself, that the database refused with a
 *     rule rather than a fault, arrives as `P2002` for a duplicate. The
 *     SQLSTATE is not in it, because Prisma has already translated it.
 *   * A statement the database refused with a rule Prisma does not model,
 *     which is what a privilege or a policy on the row is, arrives as
 *     `P2039` with the SQLSTATE in `meta.driverAdapterError.cause.code`.
 *   * A statement sent as raw SQL arrives as `P2010`, and the SQLSTATE is
 *     in the same place.
 *
 * So the SQLSTATE is looked for in all three places, and the translated
 * codes are recognised alongside it.
 */

/** The SQLSTATE of an error, wherever it happens to be. */
function sqlState(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;

  const candidate = error as {
    code?: unknown;
    meta?: {
      code?: unknown;
      driverAdapterError?: {
        cause?: { code?: unknown; originalCode?: unknown };
        originalCode?: unknown;
      };
    };
  };

  const adapter = candidate.meta?.driverAdapterError;

  /**
   * The SQLSTATE, wherever the adapter put it.
   *
   * The adapter models the errors it knows, and a modelled error keeps
   * the SQLSTATE in `cause.originalCode` and drops `cause.code`. An
   * unmodelled one keeps both. So `originalCode` is asked for first:
   * without it a unique violation raised by a raw statement reads as
   * `P2010` and is not recognised as a unique violation at all.
   */
  const original = adapter?.cause?.originalCode ?? adapter?.originalCode;
  if (typeof original === 'string') return original;

  const code = adapter?.cause?.code;
  if (typeof code === 'string') return code;

  if (typeof candidate.meta?.code === 'string') return candidate.meta.code;

  /**
   * A SQLSTATE is five digits.
   *
   * Prisma's own codes are five characters too, so a shape that accepted
   * either would let `P2010` be compared with `23505`, which is how a
   * Prisma code ends up standing in for a SQLSTATE.
   */
  if (typeof candidate.code === 'string' && /^[0-9]{5}$/.test(candidate.code)) {
    return candidate.code;
  }

  return undefined;
}

/**
 * Whether the database refused a row because it duplicates another.
 *
 * 23505 is `unique_violation`. It arrives when a slug, or any other
 * column with a unique index, is already taken: a reader's mistake
 * rather than a fault in the server, and worth saying so in words.
 *
 * Prisma has its own code for the same thing, `P2002`, and it arrives
 * when the client wrote the row rather than when a raw statement did.
 * Both are the same refusal, so both are recognised.
 */
export function isUniqueViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return true;
  }

  return sqlState(error) === '23505';
}

/**
 * Whether the database refused the row because the caller may not write it.
 *
 * 42501 is `insufficient_privilege`. It arrives when the database
 * refuses the write for a privilege reason: the grant does not allow
 * it, or a rule on the row says the caller may not write it. Either
 * way the caller asked for something the database says they may not
 * do.
 *
 * It is an authorization decision and not a fault in the server, so it is
 * answered with a 403 rather than a 500. Left as a 500 it told the caller
 * the server was broken when the server was working exactly as designed.
 *
 * A policy that refuses an insert says so in its message rather than in
 * its code, and the code that comes back is still 42501.
 */
export function isInsufficientPrivilege(error: unknown): boolean {
  return sqlState(error) === '42501';
}

/**
 * Whether the statement was cancelled because it ran too long.
 *
 * 57014 is `query_canceled`, and it is the answer the server gives when
 * a statement hits the `statement_timeout`. The statement did not fail:
 * it was stopped, and it can be run again.
 *
 * That is a different thing from a fault in the server, so it is
 * answered with a 503 and a `Retry-After` rather than a 500. The
 * timeout itself is set transaction-locally in `withUser`, so it covers
 * the queries a reader waits for and leaves the maintenance sweeps alone.
 */
export function isStatementTimeout(error: unknown): boolean {
  return sqlState(error) === '57014';
}

/**
 * Whether the transaction was given up on because it ran too long.
 *
 * Prisma's own code for it is `P2028`. The transaction's lifetime is
 * bounded separately from the statement's, so a statement that was
 * stopped by the timeout arrives as a cancellation and a transaction
 * that ran out of its own allowance arrives as this.
 */
export function isTransactionTimeout(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028') {
    return true;
  }

  return false;
}
