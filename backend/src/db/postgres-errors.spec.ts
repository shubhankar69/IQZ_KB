import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  isInsufficientPrivilege,
  isStatementTimeout,
  isTransactionTimeout,
  isUniqueViolation,
} from './postgres-errors';

/**
 * The errors the database actually raises, in the shape they arrive in.
 *
 * The adapter models the errors it knows, and the shape of a modelled
 * error is not the shape of an unmodelled one: a modelled error keeps
 * the SQLSTATE in `cause.originalCode` and drops `cause.code`, and an
 * unmodelled one keeps both. These are the six shapes that come out of
 * the live database, captured one at a time.
 */

/** The driver's own error, as the adapter wraps it. */
function driverError(cause: Record<string, unknown>): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Database error', {
    code: 'P2010',
    clientVersion: '7.10.1',
    meta: { driverAdapterError: { cause } },
  });
}

/** A Prisma error that carries the SQLSTATE in the place it is put. */
function prismaError(
  code: string,
  cause: Record<string, unknown>,
): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Database error', {
    code,
    clientVersion: '7.10.1',
    meta: { driverAdapterError: { cause } },
  });
}

/** The plain driver error, from before the adapter was in the way. */
function driverErrorWithCode(code: string): Error {
  return Object.assign(new Error('Database error'), { code });
}

describe('a unique violation', () => {
  it('is recognised when Prisma wrote the row', () => {
    const error = prismaError('P2002', {
      kind: 'UniqueConstraintViolation',
      originalCode: '23505',
    });

    expect(error.code).toBe('P2002');
    expect(isUniqueViolation(error)).toBe(true);
    expect(isInsufficientPrivilege(error)).toBe(false);
  });

  /**
   * The raw statement path.
   *
   * The adapter models a unique violation and so keeps the SQLSTATE in
   * `originalCode`, which is not where the first version of the
   * translator looked. The old translator read `cause.code`, which the
   * adapter drops for a modelled error, and fell through to the
   * Prisma code, so this was not recognised.
   */
  it('is recognised when a raw statement raised it', () => {
    const error = driverError({
      kind: 'UniqueConstraintViolation',
      originalCode: '23505',
    });

    expect(isUniqueViolation(error)).toBe(true);
  });

  it('is recognised in the shape the plain driver raises', () => {
    expect(isUniqueViolation(driverErrorWithCode('23505'))).toBe(true);
  });

  it('is not confused with a Prisma code of the same length', () => {
    const error = new Prisma.PrismaClientKnownRequestError('Raw query failed', {
      code: 'P2010',
      clientVersion: '7.10.1',
      meta: { driverAdapterError: { cause: { kind: 'TableDoesNotExist' } } },
    });

    expect(isUniqueViolation(error)).toBe(false);
  });
});

describe('a refusal by a Row Level Security policy', () => {
  it('is recognised when a raw statement raised it', () => {
    const error = driverError({
      kind: 'postgres',
      code: '42501',
      originalCode: '42501',
    });

    expect(isInsufficientPrivilege(error)).toBe(true);
  });

  it('is recognised when Prisma raised it', () => {
    const error = prismaError('P2039', {
      kind: 'postgres',
      code: '42501',
      originalCode: '42501',
    });

    expect(isInsufficientPrivilege(error)).toBe(true);
  });

  it('is not a unique violation', () => {
    const error = driverError({
      kind: 'postgres',
      code: '42501',
      originalCode: '42501',
    });

    expect(isUniqueViolation(error)).toBe(false);
  });
});

describe('the other refusals', () => {
  it('recognises a foreign key violation as neither a duplicate nor a refusal', () => {
    const error = driverError({
      kind: 'ForeignKeyConstraintViolation',
      originalCode: '23503',
    });

    expect(isUniqueViolation(error)).toBe(false);
    expect(isInsufficientPrivilege(error)).toBe(false);
  });

  it('recognises a check constraint violation as neither', () => {
    const error = driverError({
      kind: 'postgres',
      code: '23514',
      originalCode: '23514',
    });

    expect(isUniqueViolation(error)).toBe(false);
    expect(isInsufficientPrivilege(error)).toBe(false);
  });
});

describe('a statement that was stopped for running too long', () => {
  it('is recognised when the server cancelled it', () => {
    const error = driverError({
      kind: 'postgres',
      code: '57014',
      originalCode: '57014',
    });

    expect(isStatementTimeout(error)).toBe(true);
    expect(isTransactionTimeout(error)).toBe(false);
  });

  it('is recognised as a cancellation and not as a fault', () => {
    const error = driverError({
      kind: 'postgres',
      code: '57014',
      originalCode: '57014',
    });

    expect(isUniqueViolation(error)).toBe(false);
    expect(isInsufficientPrivilege(error)).toBe(false);
  });
});

describe('a transaction that was given up on', () => {
  it('is recognised by its Prisma code', () => {
    const error = new Prisma.PrismaClientKnownRequestError(
      'A commit cannot be executed on an expired transaction.',
      { code: 'P2028', clientVersion: '7.10.1' },
    );

    expect(isTransactionTimeout(error)).toBe(true);
    expect(isStatementTimeout(error)).toBe(false);
  });
});

describe('an error that is not a database error at all', () => {
  it('is not a duplicate, a refusal or a timeout', () => {
    const error = new Error('something else went wrong');

    expect(isUniqueViolation(error)).toBe(false);
    expect(isInsufficientPrivilege(error)).toBe(false);
    expect(isStatementTimeout(error)).toBe(false);
    expect(isTransactionTimeout(error)).toBe(false);
  });

  it('survives a value that is not an object', () => {
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isInsufficientPrivilege(null)).toBe(false);
    expect(isStatementTimeout('a string')).toBe(false);
  });
});
