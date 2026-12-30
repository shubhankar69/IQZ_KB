import type { QueryKind } from '@iqz-kb/shared';
import { firstExceptionName, parseErrorText } from '../../common/error-fingerprint';
import type { ClassifiedQuery } from './search.types';

/**
 * Query classification.
 *
 * How a developer types a query tells us how to search for it. A pasted
 * stack trace should find the same bug; a description in their own words
 * should find related articles. Treating both as plain text is what makes
 * most knowledge-base search feel broken.
 */

/** A stack trace has multiple lines and at least one frame marker. */
const FRAME_MARKERS = [
  /^\s*at\s+/m,
  /^\s*Caused by:/im,
  /^Traceback \(/m,
  /^\s*File ".*", line \d+/m,
  /\bat\s+\S+\(\S+:\d+\)/,
  /^\s*#\d+\s/m,
];

/** Database and HTTP error codes, which are precise enough to search directly. */
const ERROR_CODE_PATTERN =
  /\b(?:ORA-\d{5}|SQLSTATE\[[0-9A-Z]{5}\]|HTTP\s*\d{3}\b|\b(?:4\d{2}|5\d{2})\s+(?:Bad Gateway|Internal Server Error|Not Found|Unauthorized|Forbidden|Service Unavailable)\b)/i;

/** Exception names that identify an error on their own. */

export function classifyQuery(raw: string): ClassifiedQuery {
  const trimmed = raw.trim();

  if (!trimmed) {
    return {
      kind: 'text',
      raw,
      terms: '',
      exceptionClass: null,
      fingerprint: null,
      fragment: '',
      normalized: '',
    };
  }

  const lines = trimmed.split(/\r?\n/);
  const parsed = parseErrorText(trimmed);

  const looksLikeStackTrace =
    lines.length >= 3 && FRAME_MARKERS.some((pattern) => pattern.test(trimmed));

  const looksLikeErrorCode =
    ERROR_CODE_PATTERN.test(trimmed) || firstExceptionName(trimmed) !== null;

  let kind: QueryKind = 'text';
  if (looksLikeStackTrace) kind = 'stack_trace';
  else if (looksLikeErrorCode) kind = 'error_code';

  /**
   * The terms used for full-text search. For a stack trace, the frame lines
   * are noise: they match every article that touched the same library. The
   * exception class and the first meaningful message line are the signal.
   */
  const terms = kind === 'stack_trace' ? buildSearchTerms(trimmed) : trimmed;

  return {
    kind,
    raw,
    terms,
    exceptionClass: parsed.exceptionClass,
    fingerprint: parsed.fingerprint,
    fragment: parsed.fragment,
    normalized: normaliseForGrouping(terms),
  };
}

/**
 * Extract the searchable parts of a pasted stack trace: the exception class
 * and any message text that follows it.
 */
function buildSearchTerms(text: string): string {
  const parts: string[] = [];

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Skip frame lines entirely.
    if (/^at\s+/.test(trimmed)) continue;
    if (/^Caused by:/i.test(trimmed)) continue;
    if (/^File ".*", line \d+/.test(trimmed)) continue;
    if (/^[\s#]*\d+:\s*/.test(trimmed)) continue;

    parts.push(trimmed);

    // Two meaningful lines is enough for text search; the rest is noise.
    if (parts.length >= 2) break;
  }

  return parts.join(' ');
}

/**
 * Normalised form for grouping zero-result searches in the unmet-demand
 * dashboard. Lowercased, punctuation stripped, whitespace collapsed.
 */
export function normaliseForGrouping(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}
