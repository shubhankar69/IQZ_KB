import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { REDACT_OPTIONS, REDACT_PATHS, REDACTED_KEYS, REDACTION_DEPTHS } from './redaction';

/**
 * The redaction.
 *
 * This is the rule that keeps a credential out of the log, and it was
 * believed rather than measured: the list said "a wildcard", and a
 * wildcard matches one path segment, so a field three levels down was
 * never caught. The tests below are the measurement.
 */

/**
 * A record as the logger writes it.
 */
function written(record: Record<string, unknown>): Record<string, unknown> {
  let line = '';

  const destination = {
    write(chunk: string): boolean {
      line += chunk;
      return true;
    },
  };

  const logger = pino(
    { redact: REDACT_OPTIONS },
    destination as unknown as NodeJS.WritableStream,
  );

  logger.info(record);

  return JSON.parse(line) as Record<string, unknown>;
}

describe('redacting a credential', () => {
  it('removes one at the top level of a record', () => {
    const record = written({ password: 'hunter2', username: 'someone' });

    expect(record.password).toBeUndefined();
    expect(record.username).toBe('someone');
  });

  it('removes one a level down', () => {
    const record = written({ body: { password: 'hunter2' } });

    expect((record.body as Record<string, unknown>).password).toBeUndefined();
  });

  it('removes one two levels down', () => {
    const record = written({ body: { credentials: { password: 'hunter2' } } });

    const credentials = (record.body as Record<string, unknown>).credentials as Record<
      string,
      unknown
    >;

    expect(credentials.password).toBeUndefined();
  });

  /**
   * The claim the documentation makes, and the one that was not true.
   */
  it('removes one three levels down', () => {
    const record = written({ body: { credentials: { account: { password: 'hunter2' } } } });

    const credentials = (record.body as Record<string, unknown>).credentials as Record<
      string,
      unknown
    >;
    const account = credentials.account as Record<string, unknown>;

    expect(account.password).toBeUndefined();
  });

  it('removes a token wherever it is', () => {
    const record = written({ access_token: 'a', body: { refresh_token: 'b' } });

    expect(record.access_token).toBeUndefined();
    expect((record.body as Record<string, unknown>).refresh_token).toBeUndefined();
  });

  it('removes the authorization header', () => {
    const record = written({
      req: { headers: { authorization: 'Bearer a-token', host: 'example.test' } },
    });

    const headers = (record.req as Record<string, unknown>).headers as Record<string, unknown>;

    expect(headers.authorization).toBeUndefined();
    expect(headers.host).toBe('example.test');
  });

  it('removes the cookie', () => {
    const record = written({ req: { headers: { cookie: 'session=abc' } } });

    const headers = (record.req as Record<string, unknown>).headers as Record<string, unknown>;

    expect(headers.cookie).toBeUndefined();
  });

  it('leaves a field that is not a credential alone', () => {
    const record = written({ actor_id: 'b7b738b9', route: 'AdminController.listUsers' });

    expect(record.actor_id).toBe('b7b738b9');
    expect(record.route).toBe('AdminController.listUsers');
  });
});

describe('the redaction list', () => {
  it('has a path for every credential at every depth it covers', () => {
    for (const key of REDACTED_KEYS) {
      for (const depth of REDACTION_DEPTHS) {
        const path = `${'*.'.repeat(depth)}${key}`;

        expect(REDACT_PATHS).toContain(path);
      }
    }
  });

  it('has a path for every header that carries a credential', () => {
    expect(REDACT_PATHS).toContain('req.headers.authorization');
    expect(REDACT_PATHS).toContain('req.headers.cookie');
    expect(REDACT_PATHS).toContain('res.headers["set-cookie"]');
  });

  /**
   * Three levels and no more, because a log record is flat: the
   * application writes its own fields, and the only nesting is a body a
   * caller put in. A record nested deeper than that is a record that
   * should not have been written, and the fix for that is not a wider
   * redaction.
   */
  it('covers three levels and stops there', () => {
    expect(REDACTION_DEPTHS).toEqual([0, 1, 2, 3]);
  });
});
