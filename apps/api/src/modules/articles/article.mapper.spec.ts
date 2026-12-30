import { describe, expect, it } from 'vitest';
import type { DataClassification } from '@iqz-kb/shared';
import type { ArticleSelect } from '../../db/types';
import { toArticle, toArticleSummary } from './article.mapper';
import { NO_VERIFICATIONS, type ArticleParts } from './article.types';

/**
 * The masking rules.
 *
 * A classification is a handling label, and the handling it asks for is
 * enforced in one place: the mapper that turns a row into the shape the
 * API returns. Every list (search results, browse rows, duplicate
 * candidates) is built from that one function, so a rule tested here is
 * a rule every list keeps.
 *
 * The failure this guards against is silence. An article that leaks its
 * excerpt looks exactly like one that does not: the list renders, the
 * search returns, and nothing says the text was supposed to be withheld.
 */

function row(classification: DataClassification): ArticleSelect {
  return {
    id: 'a1',
    slug: 'pool-exhausted',
    title: 'Connection pool exhausted under load',
    symptom: 'HikariCP refused new connections: timeout of 30000ms',
    error_signature: 'HikariPool$PoolInitializationException',
    error_fingerprint: 'fp',
    error_fragment: 'HikariPool$PoolInitializationException',
    root_cause: 'The connection was never returned to the pool.',
    solution_md: 'Close the connection in a finally block.',
    code_text: 'Close the connection in a finally block.',
    classification,
    client_id: 'c1',
    project_id: 'p1',
    version_scope: 'Spring Boot 3.2.x',
    status: 'published',
    duplicate_of_id: null,
    superseded_by_id: null,
    created_by: 'u1',
    updated_by: 'u1',
    deleted_at: null,
    deleted_by: null,
    published_by: null,
    published_at: new Date('2026-01-01T00:00:00Z'),
    view_count: 42,
    impression_count: 7,
    click_count: 3,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-02-01T00:00:00Z'),
  };
}

function parts(reveal: boolean): ArticleParts {
  return {
    tags: [],
    counts: NO_VERIFICATIONS,
    codeBlocks: [{ id: 'cb1', position: 0, language: 'java', content: 'finally { close(); }' }],
    attachments: [],
    reveal,
  };
}

describe('the summary of an article', () => {
  it('carries the excerpt for an ordinary article', () => {
    const summary = toArticleSummary(row('general_knowledge'), [], NO_VERIFICATIONS);

    expect(summary.symptom).toBe('HikariCP refused new connections: timeout of 30000ms');
    expect(summary.excerptRestricted).toBe(false);
  });

  it('carries the excerpt for a client-internal article', () => {
    const summary = toArticleSummary(row('client_internal'), [], NO_VERIFICATIONS);

    expect(summary.symptom).not.toBe('');
    expect(summary.excerptRestricted).toBe(false);
  });

  it('withholds the excerpt of a client-confidential article', () => {
    const summary = toArticleSummary(row('client_confidential'), [], NO_VERIFICATIONS);

    // The excerpt is the text that leaks into a screenshot of a result
    // list. It goes; the title stays, so the article is still findable.
    expect(summary.symptom).toBe('');
    expect(summary.excerptRestricted).toBe(true);
    expect(summary.title).toBe('Connection pool exhausted under load');
  });

  it('withholds the excerpt of a secret article', () => {
    const summary = toArticleSummary(row('secret'), [], NO_VERIFICATIONS);

    expect(summary.symptom).toBe('');
    expect(summary.excerptRestricted).toBe(true);
  });
});

describe('the full article', () => {
  it('shows the body of an ordinary article', () => {
    const article = toArticle(row('client_confidential'), parts(false));

    // `client_confidential` withholds the excerpt from the lists. The
    // article page is a deliberate read, so the body is there.
    expect(article.symptom).toBe('HikariCP refused new connections: timeout of 30000ms');
    expect(article.rootCause).toBe('The connection was never returned to the pool.');
    expect(article.solutionMd).toBe('Close the connection in a finally block.');
  });

  it('masks the body of a secret article until it is revealed', () => {
    const masked = toArticle(row('secret'), parts(false));

    expect(masked.rootCause).toBe('');
    expect(masked.solutionMd).toBe('');
    expect(masked.errorSignature).toBe('');
    expect(masked.contentRestricted).toBe(true);
  });

  /**
   * The symptom is masked too.
   *
   * The scanner reads the symptom, so a credential pasted into it is
   * what makes the article `secret` in the first place. A mask that
   * blanked every field except that one would withhold the cause and
   * the fix and hand over the text the classification was raised for.
   */
  it('withholds the symptom of a masked article', () => {
    const masked = toArticle(row('secret'), parts(false));

    expect(masked.symptom).toBe('');
  });

  it('shows the symptom of a secret article once it is revealed', () => {
    const revealed = toArticle(row('secret'), parts(true));

    expect(revealed.symptom).toBe('HikariCP refused new connections: timeout of 30000ms');
  });

  it('withholds the code blocks of a masked article', () => {
    const masked = toArticle(row('secret'), parts(false));

    // The code blocks are extracted from the fix, so returning them while
    // the fix is blank would hand over the very text being withheld.
    expect(masked.codeBlocks).toEqual([]);
  });

  it('shows the body of a secret article once it is revealed', () => {
    const revealed = toArticle(row('secret'), parts(true));

    expect(revealed.rootCause).toBe('The connection was never returned to the pool.');
    expect(revealed.solutionMd).toBe('Close the connection in a finally block.');
    expect(revealed.codeBlocks).toHaveLength(1);
    expect(revealed.contentRestricted).toBeUndefined();
  });

  it('shows the excerpt of a secret article on the article page', () => {
    // The excerpt is redacted in the lists, not in the article itself.
    const article = toArticle(row('secret'), parts(true));

    expect(article.symptom).toBe('HikariCP refused new connections: timeout of 30000ms');
    expect(article.excerptRestricted).toBe(false);
  });
});
