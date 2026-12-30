import { describe, expect, it } from 'vitest';
import { classifyQuery, normaliseForGrouping } from './query-classifier';

const JAVA_TRACE = `java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 30000ms.
	at com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:196)
	at com.acme.checkout.OrderService.reserve(OrderService.java:142)
	at com.acme.checkout.OrderController.create(OrderController.java:57)`;

describe('classifyQuery', () => {
  it('classifies a multi-line stack trace', () => {
    const result = classifyQuery(JAVA_TRACE);

    expect(result.kind).toBe('stack_trace');
    expect(result.exceptionClass).toBe('java.sql.SQLTransientConnectionException');
    expect(result.fingerprint).toBeTruthy();
  });

  it('drops frame lines from the text terms', () => {
    const result = classifyQuery(JAVA_TRACE);

    expect(result.terms).not.toContain('com.acme.checkout.OrderService');
    expect(result.terms).toContain('Connection is not available');
  });

  it('classifies a bare exception name as an error code', () => {
    const result = classifyQuery('NullPointerException');

    expect(result.kind).toBe('error_code');
    expect(result.exceptionClass).toBe('NullPointerException');
  });

  it('classifies an Oracle error code as an error code', () => {
    const result = classifyQuery('ORA-12154: TNS: could not resolve the connect descriptor');

    expect(result.kind).toBe('error_code');
  });

  it('treats a plain description as a text query', () => {
    const result = classifyQuery('connection pool exhausted under load');

    expect(result.kind).toBe('text');
    expect(result.terms).toBe('connection pool exhausted under load');
  });

  it('handles an empty query', () => {
    const result = classifyQuery('   ');

    expect(result.kind).toBe('text');
    expect(result.terms).toBe('');
    expect(result.fingerprint).toBeNull();
  });
});

describe('normaliseForGrouping', () => {
  it('groups different phrasings of the same question', () => {
    const a = normaliseForGrouping('Connection pool exhausted!');
    const b = normaliseForGrouping('connection   pool  exhausted');

    expect(a).toBe(b);
  });

  it('strips punctuation and lowercases', () => {
    expect(normaliseForGrouping('ORA-12154: TNS error')).toBe('ora 12154 tns error');
  });
});
