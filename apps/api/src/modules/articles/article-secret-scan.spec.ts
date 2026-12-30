import { describe, expect, it } from 'vitest';
import {
  isDeEscalation,
  resolveClassification,
  scanArticleBody,
} from './article-secret-scan';

/**
 * The secret scanner, applied to an article.
 *
 * §7 says the scanner covers the body and the code blocks, and that a
 * finding escalates the article to `secret`. The code blocks are not
 * scanned separately: they are extracted out of the fix, so scanning
 * the fix scans them.
 */

const AWS_KEY = 'aws_secret_access_key = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"';

describe('scanning an article body', () => {
  it('finds a credential in the fix', () => {
    const findings = scanArticleBody({ solutionMd: `Set ${AWS_KEY} in the profile.` });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]!.pattern).toBe('AWS secret access key');
  });

  it('finds a credential in the symptom', () => {
    const findings = scanArticleBody({
      symptom: 'The stack trace said Authorization: Bearer eyJhbGciOiJIUzI1NiJ9abcdefgh.abcdefgh',
    });

    expect(findings.length).toBeGreaterThan(0);
  });

  it('says nothing about an ordinary article', () => {
    const findings = scanArticleBody({
      symptom: 'The connection pool ran out of connections under load.',
      rootCause: 'Connections were never returned to the pool.',
      solutionMd: 'Close the connection in a finally block.',
    });

    expect(findings).toEqual([]);
  });

  it('scans the code blocks, because they come out of the fix', () => {
    // The blocks are extracted from the markdown, so a credential in a
    // fenced block is in the fix, and the fix is scanned.
    const markdown = '```bash\nexport AWS_SECRET_ACCESS_KEY="wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"\n```';

    expect(scanArticleBody({ solutionMd: markdown }).length).toBeGreaterThan(0);
  });
});

describe('the classification an article is stored with', () => {
  it('is what the author chose, when nothing was found', () => {
    expect(resolveClassification('client_internal', [])).toBe('client_internal');
  });

  it('is secret, when something was', () => {
    const findings = scanArticleBody({ solutionMd: AWS_KEY });

    expect(resolveClassification('general_knowledge', findings)).toBe('secret');
  });
});

describe('lowering a classification', () => {
  it('is a de-escalation', () => {
    expect(isDeEscalation('secret', 'general_knowledge')).toBe(true);
    expect(isDeEscalation('client_confidential', 'client_internal')).toBe(true);
  });

  it('is not, when the article is being made stricter', () => {
    expect(isDeEscalation('general_knowledge', 'secret')).toBe(false);
    expect(isDeEscalation('secret', 'secret')).toBe(false);
    expect(isDeEscalation('client_internal', 'client_confidential')).toBe(false);
  });
});
