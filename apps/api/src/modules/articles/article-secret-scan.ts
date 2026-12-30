import {
  CLASSIFICATION_SENSITIVITY,
  type DataClassification,
} from '@iqz-kb/shared';
import { scanForSecrets, type SecretFinding } from '../../common/secret-scanner';

/**
 * Scanning an article's body for credentials.
 *
 * §7 says the secret scanner covers the body and the code blocks, and
 * that a finding escalates the article to `secret`. The code blocks are
 * not scanned separately: they are extracted out of the fix, so scanning
 * the fix scans them.
 */
export function scanArticleBody(article: {
  symptom?: string | null;
  errorSignature?: string | null;
  rootCause?: string | null;
  solutionMd?: string | null;
}): SecretFinding[] {
  const text = [
    article.symptom,
    article.errorSignature,
    article.rootCause,
    article.solutionMd,
  ]
    .filter((part): part is string => Boolean(part))
    .join('\n');

  return scanForSecrets(text);
}

/**
 * The classification an article is stored with.
 *
 * The scan is the floor. A body that holds a credential is `secret`,
 * whatever the author asked for: an article with a live key in it does
 * not belong in a search result, and the author did not choose that.
 */
export function resolveClassification(
  chosen: DataClassification,
  findings: SecretFinding[],
): DataClassification {
  return findings.length > 0 ? 'secret' : chosen;
}

/**
 * Whether a change makes an article *less* protected.
 *
 * §7: an author may escalate an article freely, but lowering one is a
 * curator's decision. The article may have been marked secret for a
 * reason somebody else knows (a credential the scanner found, a curator
 * who read it), and the person editing it is not the person who knows.
 */
export function isDeEscalation(
  from: DataClassification,
  to: DataClassification,
): boolean {
  return CLASSIFICATION_SENSITIVITY[to] < CLASSIFICATION_SENSITIVITY[from];
}
