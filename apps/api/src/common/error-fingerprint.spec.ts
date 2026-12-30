import { describe, expect, it } from 'vitest';
import {
  boundScanText,
  computeFingerprint,
  extractExceptionClass,
  extractFrames,
  findExceptionNames,
  firstExceptionName,
  MAX_SCAN_CHARS,
  MAX_SCAN_LINE_CHARS,
  parseErrorText,
} from './error-fingerprint';

const JAVA_TRACE = `java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 30000ms.
	at com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:196)
	at com.zaxxer.hikari.pool.HikariPool.createTimeoutException(HikariPool.java:696)
	at com.acme.checkout.OrderService.reserve(OrderService.java:142)
	at com.acme.checkout.OrderController.create(OrderController.java:57)`;

describe('extractExceptionClass', () => {
  it('finds a fully qualified Java exception', () => {
    expect(extractExceptionClass(JAVA_TRACE)).toBe(
      'java.sql.SQLTransientConnectionException',
    );
  });

  it('finds a bare Python exception name', () => {
    expect(extractExceptionClass('KeyError: \'customer_id\'')).toBe('KeyError');
  });

  it('prefers the caused-by line over the wrapper', () => {
    const trace = `java.lang.RuntimeException: wrapper
Caused by: java.lang.NullPointerException: the real cause
	at com.acme.Foo.bar(Foo.java:1)`;

    expect(extractExceptionClass(trace)).toBe('java.lang.NullPointerException');
  });

  it('returns null when there is no exception', () => {
    expect(extractExceptionClass('just some log output')).toBeNull();
  });
});

describe('extractFrames', () => {
  it('extracts at most three frames', () => {
    expect(extractFrames(JAVA_TRACE, 3)).toHaveLength(3);
  });

  it('strips line numbers so the same error matches across builds', () => {
    const rebuilt = `java.sql.SQLTransientConnectionException: Connection is not available.
	at com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:211)
	at com.zaxxer.hikari.pool.HikariPool.createTimeoutException(HikariPool.java:702)
	at com.acme.checkout.OrderService.reserve(OrderService.java:150)
	at com.acme.checkout.OrderController.create(OrderController.java:60)`;

    expect(computeFingerprint(rebuilt)).toBe(computeFingerprint(JAVA_TRACE));
  });

  it('ignores framework noise frames', () => {
    const trace = `java.lang.NullPointerException: boom
	at com.acme.Service.run(Service.java:10)
	at java.lang.Thread.run(Thread.java:840)`;

    const frames = extractFrames(trace, 3);

    expect(frames).toEqual(['com.acme.Service.run']);
  });
});

describe('computeFingerprint', () => {
  it('is stable across line-number changes', () => {
    const a = 'java.lang.NullPointerException: x\n\tat com.acme.Foo.bar(Foo.java:10)';
    const b = 'java.lang.NullPointerException: x\n\tat com.acme.Foo.bar(Foo.java:99)';

    expect(computeFingerprint(a)).toBe(computeFingerprint(b));
  });

  it('differs for different exception classes', () => {
    const a = 'java.lang.NullPointerException: x\n\tat com.acme.Foo.bar(Foo.java:10)';
    const b = 'java.lang.IllegalStateException: x\n\tat com.acme.Foo.bar(Foo.java:10)';

    expect(computeFingerprint(a)).not.toBe(computeFingerprint(b));
  });

  it('differs for different call paths', () => {
    const a = 'java.lang.NullPointerException: x\n\tat com.acme.Foo.bar(Foo.java:10)';
    const b = 'java.lang.NullPointerException: x\n\tat com.acme.Other.bar(Other.java:10)';

    expect(computeFingerprint(a)).not.toBe(computeFingerprint(b));
  });

  it('returns null when there is no exception class', () => {
    expect(computeFingerprint('just a log line')).toBeNull();
  });
});

describe('parseErrorText', () => {
  it('returns the fragment, class, frames, and fingerprint together', () => {
    const parsed = parseErrorText(JAVA_TRACE);

    expect(parsed.exceptionClass).toBe('java.sql.SQLTransientConnectionException');
    expect(parsed.frames.length).toBeGreaterThan(0);
    expect(parsed.fragment).toContain('Connection is not available');
    expect(parsed.fingerprint).toBeTruthy();
  });
});

describe('findExceptionNames', () => {
  it('finds every name, left to right and without overlap', () => {
    expect(findExceptionNames('KeyError then java.lang.NullPointerException')).toEqual([
      'KeyError',
      'java.lang.NullPointerException',
    ]);
  });

  it('stops at the limit', () => {
    expect(findExceptionNames('AError BError CError', 2)).toEqual(['AError', 'BError']);
  });

  it('needs more than the suffix alone', () => {
    expect(findExceptionNames('Error Exception Fault')).toEqual([]);
  });

  it('keeps the longest chain', () => {
    expect(firstExceptionName('Faulty.NullPointerException.MyError.acme.Error')).toBe(
      'Faulty.NullPointerException.MyError',
    );
  });

  /**
   * The scanner replaced a regular expression, and it has to keep finding
   * what that expression found: the stored fingerprints of articles already
   * in the database were computed with it.
   */
  it('agrees with the expression it replaced on generated input', () => {
    const replaced =
      /\b((?:[A-Za-z_][\w$]*\.)*(?:[A-Z][\w$]*(?:Exception|Error|Fault))|[A-Z][\w$]*(?:Exception|Error|Fault))\b/g;

    const pieces = [
      'a', 'b', 'A', 'B', 'E', 'x', 'c', 'e', 'p', 't', 'i', 'o', 'n', 'r', 'F', 'u', 'l',
      '.', '.', '.', '_', '$', '1', '9', ' ', ':', 'xxx',
      'Error', 'Exception', 'Fault', 'MyError', 'aError', 'Error.', '.MyError',
    ];

    // A fixed seed, so a failure names one input and not a different one
    // on every run.
    let seed = 20261221;
    const next = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    for (let n = 0; n < 5000; n++) {
      const length = 1 + Math.floor(next() * 14);
      let text = '';
      for (let k = 0; k < length; k++) text += pieces[Math.floor(next() * pieces.length)];

      const expected = [...text.matchAll(replaced)].map((match) => match[1]);
      expect(findExceptionNames(text), JSON.stringify(text)).toEqual(expected);
      expect(firstExceptionName(text), JSON.stringify(text)).toBe(expected[0] ?? null);
    }
  });

  /**
   * IQZ-001: text holding no exception name used to cost time quadratic in
   * its length, and 100,000 characters is what the tag-detection endpoint
   * accepts from any signed-in user. The old expression took 8.8 seconds
   * on this input, which blocks the event loop for every other request.
   *
   * The scanner is timed directly rather than through an entry point, so
   * the bounds those apply cannot hide a return to a backtracking engine.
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
      '!@#$%^&*()'.repeat(11_000),
      // A frame line that never reaches its opening bracket: the other
      // expression in this file that used to go quadratic.
      'at ' + 'a.'.repeat(50_000),
    ];

    for (const text of inputs) {
      // The best of three, so a slow first call (the JIT warming up, or
      // another test file using the CPU) does not fail a linear scan.
      let scan = Infinity;
      let fingerprint = Infinity;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const started = performance.now();
        findExceptionNames(text);
        scan = Math.min(scan, performance.now() - started);

        const next = performance.now();
        computeFingerprint(text);
        fingerprint = Math.min(fingerprint, performance.now() - next);
      }

      const label = `input of ${text.length} characters`;
      expect(scan, label).toBeLessThan(50);
      expect(fingerprint, label).toBeLessThan(50);
    }
  });
});

describe('boundScanText', () => {
  it('leaves short text alone', () => {
    const text = 'java.lang.NullPointerException: boom\n\tat com.acme.Foo.bar(Foo.java:1)';

    expect(boundScanText(text)).toBe(text);
  });

  it('cuts the whole text to its limit', () => {
    const bounded = boundScanText(`${'x'.repeat(100)}\n`.repeat(200));

    expect(bounded).toHaveLength(MAX_SCAN_CHARS);
  });

  it('cuts a single long line to the line limit, not the text limit', () => {
    expect(boundScanText('x'.repeat(20_000))).toHaveLength(MAX_SCAN_LINE_CHARS);
  });

  it('cuts each line to its own limit and keeps the line breaks', () => {
    const bounded = boundScanText(['a'.repeat(3_000), 'short', 'b'.repeat(3_000)].join('\n'));

    expect(bounded).toBe(
      ['a'.repeat(MAX_SCAN_LINE_CHARS), 'short', 'b'.repeat(MAX_SCAN_LINE_CHARS)].join('\n'),
    );
  });

  it('finds a name inside the bounds and misses one outside them', () => {
    const inside = `${'x'.repeat(800)} MyError`;
    const pastLine = `${'x'.repeat(1_200)} MyError`;
    const pastText = `${'x'.repeat(100)}\n`.repeat(80) + 'MyError';

    expect(extractExceptionClass(inside)).toBe('MyError');
    expect(extractExceptionClass(pastLine)).toBeNull();
    expect(extractExceptionClass(pastText)).toBeNull();
    expect(computeFingerprint(pastText)).toBeNull();
  });
});
