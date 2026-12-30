import { describe, expect, it } from 'vitest';
import { redactSecrets } from './redact-secrets';

/**
 * The redactor.
 *
 * The text it is applied to is whatever a user pasted into a search box,
 * and the product is built around pasting stack traces. A stack trace
 * routinely carries a connection string, a bearer token or a password,
 * and the copy that is kept is one every administrator can read.
 */
describe('redacting a search query', () => {
  it('removes the password from a connection string', () => {
    const result = redactSecrets('could not connect to postgres://app:hunter2@db:5432/prod');

    expect(result.text).not.toContain('hunter2');
    expect(result.text).toContain('postgres://app:');
    expect(result.text).toContain('@db:5432/prod');
  });

  it('removes a password that contains an @', () => {
    const result = redactSecrets('postgres://app:p@ssw0rd@db:5432/prod');

    expect(result.text).not.toContain('p@ssw0rd');
    expect(result.text).not.toContain('ssw0rd');
  });

  it('removes a password from an assignment', () => {
    const result = redactSecrets('jdbc.password=hunter2secret;');

    expect(result.text).not.toContain('hunter2secret');
  });

  it('removes a quoted api key', () => {
    const result = redactSecrets('api_key = "sk-live-abcdef1234567890"');

    expect(result.text).not.toContain('sk-live-abcdef1234567890');
  });

  it('removes a bearer token', () => {
    const result = redactSecrets('Authorization: Bearer abcdefghijklmnop1234567890');

    expect(result.text).not.toContain('abcdefghijklmnop1234567890');
  });

  it('removes a JSON web token', () => {
    const jwt =
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';

    expect(redactSecrets(`token ${jwt}`).text).not.toContain('dBjftJeZ4CVPmB92K27uhbUJU1p1r');
  });

  it('removes a provider token', () => {
    expect(redactSecrets('AKIAIOSFODNN7EXAMPLE').text).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(
      redactSecrets('ghp_1234567890abcdefghijklmnopqrstuvwxyz').text,
    ).not.toContain('ghp_1234567890');
  });

  it('leaves a query that holds nothing alone', () => {
    const query = 'java.sql.SQLTransientConnectionException: Connection is not available';

    const result = redactSecrets(query);

    expect(result.text).toBe(query);
    expect(result.removed).toBe(0);
  });

  it('leaves the word password alone when it is not a value', () => {
    const result = redactSecrets('the password policy was discussed');

    expect(result.text).toBe('the password policy was discussed');
    expect(result.removed).toBe(0);
  });

  it('counts what it removed', () => {
    expect(redactSecrets('password=hunter2secret').removed).toBeGreaterThan(0);
  });

  it('reports nothing left behind, so a pattern that falls behind is seen', () => {
    expect(redactSecrets('postgres://app:hunter2@db/prod').remaining).toBe(0);
  });

  it('handles an empty query', () => {
    expect(redactSecrets('').text).toBe('');
    expect(redactSecrets('').removed).toBe(0);
  });

  it('does not remove the marker when it runs twice', () => {
    const once = redactSecrets('password=hunter2secret');
    const twice = redactSecrets(once.text);

    expect(twice.text).toContain('[redacted]');
    expect(twice.removed).toBe(0);
  });
});
