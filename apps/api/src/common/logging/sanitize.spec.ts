import { describe, expect, it } from 'vitest';
import { describeDatabaseError, describeError, sanitizeLogText } from './sanitize';

/**
 * The sanitiser.
 *
 * The rules it holds to are the ones a log has to hold to: a value may
 * not carry a newline, a value may not carry a statement, and a value
 * may not be long enough to break the line it is on.
 */
describe('sanitizing a value for a log', () => {
  it('turns a newline into a space', () => {
    expect(sanitizeLogText('first\nsecond')).toBe('first second');
  });

  it('turns a carriage return and a newline into one space', () => {
    expect(sanitizeLogText('first\r\nsecond')).toBe('first second');
  });

  it('removes a control character rather than writing it', () => {
    expect(sanitizeLogText('a\u0000b')).toBe('a b');
  });

  it('removes a zero-width character, which changes what a line reads as', () => {
    expect(sanitizeLogText('admin\u200buser')).toBe('admin user');
  });

  it('cuts a value to the length a line can carry', () => {
    const long = 'x'.repeat(1_000);

    expect(sanitizeLogText(long).length).toBeLessThanOrEqual(503);
    expect(sanitizeLogText(long)).toContain('...');
  });

  it('leaves an ordinary value alone', () => {
    expect(sanitizeLogText('a pool exhausted after 30000ms')).toBe(
      'a pool exhausted after 30000ms',
    );
  });
});

describe('describing an error', () => {
  it('keeps the name and the message', () => {
    const described = describeError(new TypeError('a thing went wrong'));

    expect(described.name).toBe('TypeError');
    expect(described.message).toBe('a thing went wrong');
  });

  it('leaves the stack out unless it is asked for', () => {
    expect(describeError(new Error('x')).stack).toBeUndefined();
    expect(describeError(new Error('x'), { includeStack: true }).stack).toContain('Error');
  });

  it('keeps a code that looks like a code', () => {
    expect(describeError(Object.assign(new Error('x'), { code: '23505' })).code).toBe('23505');
  });

  it('drops a code that is not one', () => {
    expect(
      describeError(Object.assign(new Error('x'), { code: 'a code with spaces' })).code,
    ).toBeUndefined();
  });

  it('describes something that is not an error at all', () => {
    expect(describeError('just a string').message).toBe('just a string');
  });
});

describe('describing a database error', () => {
  /**
   * A database error as the driver hands it over.
   */
  function pgError() {
    return Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
      severity: 'ERROR',
      detail: 'Key (email)=(someone@example.test) already exists.',
      hint: null,
      position: '42',
      internalPosition: '7',
      internalQuery: 'insert into "users" ("email") values ($1)',
      where: 'insert into "users"',
      schema: 'public',
      table: 'users',
      column: 'email',
    });
  }

  it('keeps the code, which is the part that says what happened', () => {
    expect(describeDatabaseError(pgError()).code).toBe('23505');
  });

  it('drops the statement that failed', () => {
    expect(JSON.stringify(describeDatabaseError(pgError()))).not.toContain('insert into');
  });

  it('drops the row that caused the failure', () => {
    expect(JSON.stringify(describeDatabaseError(pgError()))).not.toContain('someone@example.test');
  });

  it('drops the schema, the table and the column', () => {
    const described = JSON.stringify(describeDatabaseError(pgError()));

    expect(described).not.toContain('"table"');
    expect(described).not.toContain('"column"');
    expect(described).not.toContain('"schema"');
  });

  it('keeps the message, which names the constraint', () => {
    expect(describeDatabaseError(pgError()).message).toContain('unique constraint');
  });

  it('turns a numeric code into a string', () => {
    expect(describeDatabaseError(Object.assign(new Error('x'), { code: 23503 })).code).toBe(
      '23503',
    );
  });
});
