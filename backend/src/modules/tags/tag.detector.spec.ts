import { describe, expect, it } from 'vitest';
import { detectTags } from './tag.detector';

describe('detectTags', () => {
  it('extracts an error code from a trace and keeps the simple name', () => {
    const tags = detectTags(
      'java.sql.SQLTransientConnectionException: request timed out after 30000ms.',
    );

    expect(tags).toContainEqual(
      expect.objectContaining({ slug: 'sqltransientconnectionexception', kind: 'error_code' }),
    );
  });

  it('suggests a technology from a keyword', () => {
    const tags = detectTags('Spring Boot autoconfig failed to start');

    expect(tags).toContainEqual(expect.objectContaining({ slug: 'spring-boot' }));
  });

  it('finds nothing in plain prose', () => {
    expect(detectTags('the connection pool was exhausted again this morning')).toEqual([]);
  });

  /**
   * Defence in depth behind the linear scanner: whatever a caller pastes,
   * the detector reads a bounded amount of it.
   */
  it('reads only the head of the text', () => {
    const inside = `${'x'.repeat(800)} MyError`;
    const pastLine = `${'x'.repeat(1_200)} MyError`;
    const pastText = `${'x'.repeat(100)}\n`.repeat(80) + 'MyError';

    expect(detectTags(inside)).toContainEqual(expect.objectContaining({ slug: 'myerror' }));
    expect(detectTags(pastLine)).toEqual([]);
    expect(detectTags(pastText)).toEqual([]);
  });

  /**
   * IQZ-001: this endpoint takes 100,000 characters from any signed-in
   * user, and the exception-name expression used to cost 8.8 seconds on
   * the input below, which blocks the event loop for every other request.
   */
  it('stays linear on adversarial input', () => {
    const inputs = [
      'a.'.repeat(50_000),
      'a.'.repeat(25_000) + 'Error' + 'a.'.repeat(25_000),
      'a'.repeat(100_000),
      'a.\n'.repeat(25_000),
      'A$'.repeat(50_000),
      'MyError$'.repeat(12_500),
      'AError.'.repeat(14_000),
      'ORA-'.repeat(20_000),
      ('400 ' + 'a'.repeat(200) + ' ').repeat(490),
      '!@#$%^&*()'.repeat(11_000),
    ];

    for (const text of inputs) {
      // The best of three, so a slow first call (the JIT warming up, or
      // another test file using the CPU) does not fail a linear scan.
      let elapsed = Infinity;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const started = performance.now();
        detectTags(text);
        elapsed = Math.min(elapsed, performance.now() - started);
      }

      expect(elapsed, `input of ${text.length} characters`).toBeLessThan(50);
    }
  });
});
