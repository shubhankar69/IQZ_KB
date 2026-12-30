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
 *     which is what a Row Level Security policy is, arrives as `P2039`
 *     with the SQLSTATE in `meta.driverAdapterError.cause.code`.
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
      driverAdapterError?: { cause?: { code?: unknown }; originalCode?: unknown };
    };
  };

  const adapter = candidate.meta?.driverAdapterError;

  if (typeof adapter?.cause?.code === 'string') return adapter.cause.code;
  if (typeof adapter?.originalCode === 'string') return adapter.originalCode;
  if (typeof candidate.meta?.code === 'string') return candidate.meta.code;

  // A code that is not one of Prisma's own is the SQLSTATE itself.
  if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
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
 * 42501 is `insufficient_privilege`. It arrives when a Row Level Security
 * policy refuses the write, which is the backstop doing its job: the
 * caller asked for something the policies say they may not do.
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
