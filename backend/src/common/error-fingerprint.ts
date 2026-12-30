import { createHash } from 'node:crypto';

/**
 * Error fingerprinting.
 *
 * The same bug appears in many projects, and the stack trace is nearly
 * identical each time, except for line numbers, which shift between
 * builds. Stripping them is what lets one article match the same error
 * across environments and deployments.
 *
 * The fingerprint is a hash of the exception class plus the top three
 * frames, reduced to `package.Class.method`.
 */

interface ParsedError {
  /** Fully qualified exception class, e.g. `java.lang.NullPointerException`. */
  exceptionClass: string | null;
  /** Stack frames, reduced to `package.Class.method`, in order. */
  frames: string[];
  /** The most informative single line, used for trigram matching. */
  fragment: string;
  /** The hash of the normalised signature, or null when no exception was found. */
  fingerprint: string | null;
}

/**
 * Matches Java, .NET, Python, Node, and Go style exception names.
 *
 * Java and .NET are fully qualified (`java.lang.NullPointerException`,
 * `System.NullReferenceException`); Python, Node, and Go use a bare name
 * (`KeyError`, `TypeError`).
 *
 * This is a hand-written scanner rather than a regular expression, because
 * the expression it replaced was quadratic:
 *
 *   /\b((?:[A-Za-z_][\w$]*\.)*(?:[A-Z][\w$]*(?:Exception|Error|Fault))|...)\b/
 *
 * The engine tried every start position, and from each one it had to walk
 * the whole dotted prefix before it could rule the position out, so text
 * holding no exception name cost time quadratic in its length. Measured
 * on `"a."` repeated, a 99,000 character body took 8.8 seconds of
 * synchronous CPU, which blocks every other request on the event loop.
 *
 * The scanner indexes the text once and resolves each dotted chain once,
 * so the cost is linear in the length of the text, and it finds exactly
 * what the expression found: the longest dotted prefix ending in a name.
 * The entry points below hand it bounded text: see `boundScanText`.
 */

/**
 * How much text a scan is allowed to read.
 *
 * Defence in depth behind the scanner, which is linear and so does not
 * need a bound: should anyone put a backtracking expression back in its
 * place, these keep the worst case to a few milliseconds of the event
 * loop instead of seconds. They also mean that one request cannot make
 * the API do unbounded work, whatever the text path does next.
 *
 * The cost is real but small: a name that sits past the bounds is not
 * found. A stack trace names its exception on its first line, so the
 * limit only bites on a paste that is one very long line.
 */
export const MAX_SCAN_CHARS = 8_000;
export const MAX_SCAN_LINE_CHARS = 1_000;

/**
 * Bound what a scan reads: the head of the text, with every line cut to
 * its own limit. Line breaks are kept, so line-oriented callers see the
 * same lines they would have.
 */
export function boundScanText(text: string): string {
  const head = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;
  if (head.length <= MAX_SCAN_LINE_CHARS) return head;

  return head
    .split('\n')
    .map((line) => (line.length > MAX_SCAN_LINE_CHARS ? line.slice(0, MAX_SCAN_LINE_CHARS) : line))
    .join('\n');
}

/** The endings that make a name. */
const EXCEPTION_SUFFIXES = ['Exception', 'Error', 'Fault'] as const;

const DOT = 46;

/** `\b` counts exactly `[A-Za-z0-9_]` as word characters; `$` is not one. */
function isBoundaryChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  );
}

/** A character a name segment may hold: `[\w$]`. */
function isSegmentChar(code: number): boolean {
  return isBoundaryChar(code) || code === 36; // $
}

/** `[A-Za-z_]`. */
function isIdentifierStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

/** `[A-Z]`. */
function isUpperCase(code: number): boolean {
  return code >= 65 && code <= 90;
}

/**
 * Every exception name in `text`, left to right and non-overlapping, which
 * is what a global match of the old expression produced.
 *
 * A name is one segment, or a dotted chain of segments, whose last segment
 * starts with a capital letter and ends with one of the suffixes. `limit`
 * stops the scan early, for callers that only want the first one.
 *
 * The text is read in three passes, none of which revisits a character:
 * the runs of `[\w$]` are indexed, each run's candidate name endings are
 * recorded, and the dotted chains are resolved once and remembered.
 */
export function findExceptionNames(text: string, limit = Infinity): string[] {
  const { length } = text;

  // Every maximal run of segment characters, in order. A name is built
  // from whole runs joined by single dots.
  const runStart: number[] = [];
  const runEnd: number[] = [];
  for (let i = 0; i < length; ) {
    if (!isSegmentChar(text.charCodeAt(i))) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < length && isSegmentChar(text.charCodeAt(j))) j += 1;
    runStart.push(i);
    runEnd.push(j);
    i = j;
  }
  const runCount = runStart.length;

  /**
   * The run that continues a dotted chain after `run`, or -1 when the
   * chain ends there: the next run has to sit behind exactly one dot and
   * start like an identifier.
   */
  const nextRun = (run: number): number => {
    const end = runEnd[run]!;
    if (run + 1 >= runCount) return -1;
    if (text.charCodeAt(end) !== DOT || runStart[run + 1] !== end + 1) return -1;
    return isIdentifierStart(text.charCodeAt(end + 1)) ? run + 1 : -1;
  };

  /**
   * The positions in `run` where a name can end, each with the length of
   * the suffix that ends there, flat in one array. A name ends at a word
   * boundary, and `$` is not a word character, so a name may stop before a
   * `$` inside its own run: `MyError$id` holds `MyError`.
   */
  const endings = new Map<number, number[]>();
  const endingsFor = (run: number): number[] => {
    const cached = endings.get(run);
    if (cached) return cached;

    const found: number[] = [];
    const start = runStart[run]!;
    const end = runEnd[run]!;
    for (let p = start + 1; p <= end; p += 1) {
      if (p < end && isBoundaryChar(text.charCodeAt(p))) continue;

      for (const suffix of EXCEPTION_SUFFIXES) {
        if (text.endsWith(suffix, p)) {
          found.push(p, suffix.length);
          break;
        }
      }
    }

    endings.set(run, found);
    return found;
  };

  /**
   * Where a name starting at `start` inside `run` ends, or -1. The longest
   * name wins, which is what the greedy expression produced, and a name
   * has to be longer than its suffix, so a bare `Error` is not one.
   */
  const nameEndIn = (run: number, start: number): number => {
    if (!isUpperCase(text.charCodeAt(start))) return -1;

    const found = endingsFor(run);
    for (let k = found.length - 2; k >= 0; k -= 2) {
      // Only endings within a suffix length of the start can fail this,
      // so the walk down stops almost immediately.
      if (found[k]! - start > found[k + 1]!) return found[k]!;
    }
    return -1;
  };

  /**
   * Where the name that a chain entering `run` at its own start ends, or
   * -1. The expression preferred the longest chain, so a name in a later
   * run wins over one in this run.
   */
  const chainEnd = new Map<number, number>();
  const endFromRun = (run: number): number => {
    const known = chainEnd.get(run);
    if (known !== undefined) return known;

    // Walk forward to the end of the chain, or to a run already resolved,
    // then settle every run passed on the way back.
    const walked: number[] = [];
    const ownEnds: number[] = [];
    let cursor = run;
    let beyond = -1;
    for (;;) {
      walked.push(cursor);
      ownEnds.push(nameEndIn(cursor, runStart[cursor]!));

      const next = nextRun(cursor);
      if (next === -1) break;

      const resolved = chainEnd.get(next);
      if (resolved !== undefined) {
        beyond = resolved;
        break;
      }
      cursor = next;
    }

    // A name in a later run wins over one in an earlier run, because the
    // expression preferred the longest chain, so each run takes the last
    // name at or after it.
    let answer = beyond;
    for (let k = walked.length - 1; k >= 0; k -= 1) {
      const own = ownEnds[k]!;
      answer = answer !== -1 ? answer : own;
      chainEnd.set(walked[k]!, answer);
    }

    return answer;
  };

  const names: string[] = [];
  let run = 0;
  let i = 0;

  while (i < length && names.length < limit) {
    while (run < runCount && runEnd[run]! <= i) run += 1;
    if (run >= runCount) break;
    if (i < runStart[run]!) i = runStart[run]!;

    // A name starts at a word boundary, so the character before it must
    // not be a word character.
    if (
      !isIdentifierStart(text.charCodeAt(i)) ||
      (i > 0 && isBoundaryChar(text.charCodeAt(i - 1)))
    ) {
      i += 1;
      continue;
    }

    const next = nextRun(run);
    const later = next === -1 ? -1 : endFromRun(next);
    const matchEnd = later !== -1 ? later : nameEndIn(run, i);

    if (matchEnd === -1) {
      i += 1;
    } else {
      names.push(text.slice(i, matchEnd));
      i = matchEnd;
    }
  }

  return names;
}

/** The first exception name in `text`, or null when there is none. */
export function firstExceptionName(text: string): string | null {
  return findExceptionNames(text, 1)[0] ?? null;
}

/** Frames we deliberately ignore: they carry no signal about the cause. */
const IGNORED_FRAMES = new Set([
  'java.lang.Thread.run',
  'java.util.concurrent.ThreadPoolExecutor.runWorker',
  'java.util.concurrent.ThreadPoolExecutor$Worker.run',
  'org.apache.catalina.core.threads.StandardThreadExecutor$StandardThreadExecutor.run',
  'jdk.internal.reflect.NativeMethodAccessorImpl.invoke0',
  'java.base/jdk.internal.reflect.NativeMethodAccessorImpl.invoke0',
]);

/** Frame extraction, most specific pattern first. */
const FRAME_PATTERNS: RegExp[] = [
  // Java:     at com.example.Service.handle(Service.java:42)
  // .NET:     at Example.Service.Handle() in Service.cs:line 42
  // Node:     at Object.<anonymous> (/app/index.js:1:2)
  //
  // One character class, no nested quantifier. It used to read
  // `[\w$.<>\[\]]+(?:\.[\w$<>[\]]+)*`, which was ambiguous, because the
  // class already holds the dot: a frame line that never reached its
  // opening bracket cost 12.7 seconds at 100,000 characters, more than
  // the exception pattern did. The class matches a dotted path on its
  // own, and `(` is not in it, so the capture is the same.
  /^\s*at\s+([\w$.<>\[\]]+)\s*\(/,
  // Python:   File "app.py", line 42, in handler
  /^\s*File\s+"[^"]+",\s*line\s+\d+,\s*in\s+(\S+)/,
  // V8:       at foo (/app/index.js:1:2)
  /^\s*([\w$]+)\s*\(/,
];

/**
 * Reduce a stack frame to `package.Class.method`, dropping the file path
 * and the line number.
 */
function normaliseFrame(raw: string): string {
  return raw
    .replace(/\(.*$/, '')
    .replace(/<anonymous>/, '<anonymous>')
    .trim();
}

/**
 * Extract the exception class from free text.
 *
 * The first match wins, except that `Caused by:` lines take precedence
 * because they name the root cause rather than the wrapper.
 *
 * Only the head of the text is read: see `boundScanText`.
 */
export function extractExceptionClass(text: string): string | null {
  const bounded = boundScanText(text);
  const lines = bounded.split(/\r?\n/);

  // Prefer a "Caused by" line: it names the underlying cause.
  const causedBy = lines.find((line) => /caused by:/i.test(line));
  const candidate = causedBy ?? bounded;

  return firstExceptionName(candidate);
}

/**
 * Extract up to `limit` stack frames from free text.
 *
 * Only the head of the text is read: see `boundScanText`.
 */
export function extractFrames(text: string, limit = 3): string[] {
  const frames: string[] = [];

  for (const line of boundScanText(text).split(/\r?\n/)) {
    if (frames.length >= limit) break;

    // A frame line starts with "at ", or is a Python frame line.
    const looksLikeFrame = /^\s*at\s+/.test(line) || /^\s*File\s+"[^"]+",\s*line\s+\d+/.test(line);
    if (!looksLikeFrame) continue;

    for (const pattern of FRAME_PATTERNS) {
      const match = line.match(pattern);
      if (match?.[1]) {
        const normalised = normaliseFrame(match[1]);
        if (normalised && !IGNORED_FRAMES.has(normalised)) {
          frames.push(normalised);
        }
        break;
      }
    }
  }

  return frames;
}

/**
 * Pick the line most likely to identify the error, for trigram matching
 * against a stored error signature.
 *
 * Only the head of the text is read: see `boundScanText`.
 */
function extractFragment(text: string): string {
  const lines = boundScanText(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const exceptionLine = lines.find((l) => firstExceptionName(l) !== null);
  if (exceptionLine) return exceptionLine.slice(0, 500);

  return (lines[0] ?? '').slice(0, 500);
}

/**
 * Normalise a signature and hash it.
 */
export function computeFingerprint(text: string): string | null {
  const exceptionClass = extractExceptionClass(text);
  if (!exceptionClass) return null;

  const frames = extractFrames(text, 3);
  const normalised = `${exceptionClass}|${frames.join('|')}`;

  return createHash('sha256').update(normalised).digest('hex');
}

/**
 * Parse a block of text into everything the search layer needs.
 */
export function parseErrorText(text: string): ParsedError {
  return {
    exceptionClass: extractExceptionClass(text),
    frames: extractFrames(text, 3),
    fragment: extractFragment(text),
    fingerprint: computeFingerprint(text),
  };
}
