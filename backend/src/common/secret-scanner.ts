/**
 * Secret scanning.
 *
 * For a developer knowledge base, the realistic risk in an uploaded log or a
 * pasted code block is not malware: it is credentials. A log file with a
 * JDBC password or a bearer token is far more likely than a virus, and far
 * more damaging.
 *
 * These patterns are deliberately conservative: a match flags the content for
 * human review rather than blocking it outright, because a fixed version of
 * "password" is usually a placeholder.
 */

export interface SecretFinding {
  pattern: string;
  /** The matched text, truncated and partially redacted. */
  sample: string;
  /** Where it was found, for the review UI. */
  line: number;
}

/**
 * What a redacted value is replaced with.
 *
 * Every variant the redactor writes starts with this, so a match that
 * contains it has already been redacted and is not a finding: content
 * that has been through the redactor must not be flagged for review
 * again, and a count of what is left must not count the marker as a
 * secret.
 */
const REDACTION_MARKER = '[redacted]';

/**
 * Whether a match has already been redacted.
 */
function isRedacted(text: string): boolean {
  return text.includes(REDACTION_MARKER);
}

interface Rule {
  name: string;
  pattern: RegExp;
  /** How much of the match to show in the finding sample. */
  redact?: boolean;
}

const RULES: Rule[] = [
  {
    name: 'AWS access key id',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    redact: true,
  },
  {
    name: 'AWS secret access key',
    pattern: /\baws_secret_access_key\s*[=:]\s*['"]?([A-Za-z0-9/+=]{40})['"]?/gi,
    redact: true,
  },
  {
    name: 'Private key block',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  {
    name: 'JSON web token',
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    redact: true,
  },
  {
    name: 'Authorization bearer header',
    pattern: /\bauthorization\s*[=:]\s*['"]?bearer\s+([A-Za-z0-9._~+/-]{16,})/gi,
    redact: true,
  },
  {
    name: 'Password in connection string',
    pattern: /\b(?:password|pwd)\s*=\s*([^\s;'"&]{6,})/gi,
    redact: true,
  },
  {
    name: 'Generic API key assignment',
    pattern: /\b(?:api[_-]?key|apikey|secret[_-]?key|access[_-]?token)\s*[=:]\s*['"]([^'"]{12,})['"]/gi,
    redact: true,
  },
  {
    name: 'Slack token',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    redact: true,
  },
  {
    name: 'GitHub token',
    pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
    redact: true,
  },
];

/**
 * Redact a match so the finding can be displayed without reproducing the
 * secret in full.
 */
function redactSample(text: string): string {
  if (text.length <= 8) return '***';
  return `${text.slice(0, 4)}****${text.slice(-2)}`;
}

export function scanForSecrets(text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  if (!text) return findings;

  for (const rule of RULES) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(text)) !== null) {
      const matchedText = match[0];

      /**
       * A match that is already the marker is not a finding.
       *
       * Content that has been through the redactor is not content that
       * needs reviewing, and a rule that matches the marker would report
       * every redacted value as a secret that is still there.
       */
      if (isRedacted(matchedText)) continue;

      const secret = match[1] ?? matchedText;

      const lineNumber = text.slice(0, match.index).split(/\r?\n/).length;

      findings.push({
        pattern: rule.name,
        sample: rule.redact ? redactSample(secret) : matchedText.slice(0, 80),
        line: lineNumber,
      });

      // Stop after a handful of findings per rule; one pattern matching
      // fifty times is one problem, not fifty.
      if (findings.filter((f) => f.pattern === rule.name).length >= 5) break;
    }
  }

  return findings;
}

/**
 * Whether the content should be escalated to `secret` classification.
 */
export function containsSecrets(text: string): boolean {
  return scanForSecrets(text).length > 0;
}

/**
 * Replace every match of every rule, and say how many there were.
 *
 * `scanForSecrets` reports findings for a human to review, so it stops
 * after a handful per rule: one pattern matching fifty times is one
 * problem, not fifty. This one removes them, so it must not stop: a
 * secret that is left behind because the count was capped is a secret
 * that was written down.
 *
 * The whole match is replaced rather than the captured group, because the
 * rule set does not say which part of a match is the secret and which is
 * the syntax around it.
 */
export function redactSecretMatches(
  text: string,
  replacement = REDACTION_MARKER,
): { text: string; removed: number } {
  if (!text) return { text, removed: 0 };

  let redacted = text;
  let removed = 0;

  for (const rule of RULES) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);

    redacted = redacted.replace(pattern, (match: string) => {
      /**
       * A match that already carries the marker has been redacted by a
       * pass that ran before this one.
       *
       * Without the check, `password=hunter2` becomes `password=[redacted]`
       * and then becomes `[redacted]`: the second pass removes the word
       * that says what was removed, and the text stops saying anything.
       */
      if (isRedacted(match)) return match;

      removed += 1;
      return replacement;
    });
  }

  return { text: redacted, removed };
}
