import { redactSecretMatches, scanForSecrets } from '../secret-scanner';

/**
 * Whether a piece of text has already been redacted.
 *
 * The marker is what every replacement starts with, so a match that
 * contains it has been through the redactor already. Redacting it again
 * would replace the word that says what was removed, and the text would
 * stop saying anything: `password=[redacted]` would become `[redacted]`.
 */
function isRedacted(text: string): boolean {
  return text.includes('[redacted');
}

/**
 * What the redactor replaced.
 */
interface RedactionResult {
  /** The text with every detected secret removed. */
  text: string;
  /** How many secrets were removed. */
  removed: number;
  /** How many the patterns could not remove, which should always be zero. */
  remaining: number;
}

/**
 * The patterns that are replaced wholesale, not just the ones the scanner
 * flags.
 *
 * The scanner is deliberately conservative: it flags content for human
 * review rather than blocking it, because a fixed version of `password`
 * is usually a placeholder. A log is a different question. A log is read
 * by people who were not there, and a placeholder that turns out to be a
 * real credential is a credential in a database row that every
 * administrator can read.
 *
 * So the two are separate: the scanner decides whether an article should
 * be escalated, and the redactor decides what may be written down. A
 * query that holds a connection string with a password is still a useful
 * search, and the search still works when the password is gone.
 */
const REDACTIONS: Array<{ pattern: RegExp; replacement: string }> = [
  /**
   * A URL with a password in it: `postgres://user:secret@host/db`.
   *
   * The password part is greedy up to the last `@` before a slash or a
   * space, because a password is allowed to contain an `@` and the
   * pattern that stopped at the first one left the rest of the password
   * in the text.
   */
  {
    pattern: /\b([a-z][a-z0-9+.-]*:\/\/[^\s@/]+):[^\s/]+@/gi,
    replacement: '$1:[redacted]@',
  },
  // `password=`, `pwd=`, `passwd=` and the rest, in any assignment form.
  {
    pattern: /\b(pass(?:word|wd)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret)\b(\s*[=:]\s*)(['"]?)[^\s;'"&]{4,}\3/gi,
    replacement: '$1$2[redacted]',
  },
  // An authorization header, however it is written.
  {
    pattern: /\b(authorization\s*[=:]\s*['"]?(?:bearer|basic)\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
    replacement: '$1[redacted]',
  },
  // A JWT, which is recognisable by its own shape.
  {
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[redacted-jwt]',
  },
  // The provider-specific token shapes.
  { pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: '[redacted-key]' },
  { pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, replacement: '[redacted-token]' },
  { pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, replacement: '[redacted-token]' },
];

/**
 * Remove the credentials from a piece of text before it is written down.
 *
 * The text this is applied to is whatever a user typed into a search box.
 * The product is built around pasting stack traces, and a stack trace
 * routinely carries a connection string, a bearer token or a password. The
 * raw text is stored so that the unmet-demand dashboard can show the
 * phrasings people actually used, and every administrator can read it.
 *
 * So the text is redacted on the way in. A search still finds what it
 * would have found, because the search runs on the query the caller sent
 * and not on the stored copy, and the stored copy no longer holds a
 * credential.
 *
 * The scanner runs as well, so that anything the patterns above miss is
 * still counted. The count is what a deployment watches to know whether
 * the patterns are keeping up.
 */
export function redactSecrets(text: string): RedactionResult {
  if (!text) return { text, removed: 0, remaining: 0 };

  let redacted = text;
  let removed = 0;

  for (const { pattern, replacement } of REDACTIONS) {
    const matcher = new RegExp(pattern.source, pattern.flags);

    redacted = redacted.replace(matcher, (...args) => {
      const matched = args[0] as string;

      // A match that is already the marker has been redacted before.
      if (isRedacted(matched)) return matched;

      removed += 1;
      // The replacement may refer to a capture group, which the callback
      // receives as its arguments before the offset and the whole string.
      return replacement.replace(/\$(\d)/g, (_, group) => String(args[Number(group)] ?? ''));
    });
  }

  /**
   * The scanner's own rules, applied to whatever is left.
   *
   * They are the conservative set, so this catches the shapes the
   * context-preserving patterns above do not describe, and it removes
   * them rather than reporting them.
   */
  const scanned = redactSecretMatches(redacted);
  redacted = scanned.text;
  removed += scanned.removed;

  /**
   * What is still there.
   *
   * It should be nothing. It is counted rather than asserted, because a
   * rule that stops matching is not a failure of the request that
   * triggered it, and a deployment that watches the count will see the
   * pattern set falling behind before the content does.
   */
  const remaining = scanForSecrets(redacted).length;

  return { text: redacted, removed, remaining };
}
