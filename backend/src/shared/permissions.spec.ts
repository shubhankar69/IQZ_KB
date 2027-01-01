import { describe, expect, it } from 'vitest';
import {
  canDeEscalateClassification,
  canDeleteComment,
  canDiscoverSecret,
  canVerifyFix,
  filterableClassifications,
} from './permissions';

/**
 * Who may judge a fix, and who may take a comment down.
 *
 * Both rules live here so that the API and the page cannot disagree: a
 * button the page offers and the API refuses is a page that lies, and a
 * button the page hides and the API allows is a rule nobody can see.
 */

const AUTHOR = 'author-1';
const READER = 'reader-1';

describe('verifying a fix', () => {
  it('is allowed for a developer who did not write the article', () => {
    expect(canVerifyFix('developer', READER, AUTHOR)).toBe(true);
  });

  it('is refused for the author of the article', () => {
    expect(canVerifyFix('developer', AUTHOR, AUTHOR)).toBe(false);
  });

  it('is refused for the author even when they are a curator', () => {
    expect(canVerifyFix('admin', AUTHOR, AUTHOR)).toBe(false);
  });

  it('is refused for a reader', () => {
    expect(canVerifyFix('viewer', READER, AUTHOR)).toBe(false);
  });

  it('is refused for somebody who is not signed in', () => {
    expect(canVerifyFix('developer', undefined, AUTHOR)).toBe(false);
  });

  it('is refused when the article has no author to compare with', () => {
    expect(canVerifyFix('developer', READER, undefined)).toBe(false);
  });
});

describe('deleting a comment', () => {
  it('is allowed for the author of the comment', () => {
    expect(canDeleteComment('developer', READER, READER)).toBe(true);
  });

  it('is refused for somebody else who is not a curator', () => {
    expect(canDeleteComment('developer', READER, AUTHOR)).toBe(false);
  });

  it('is allowed for a curator', () => {
    expect(canDeleteComment('editor', READER, AUTHOR)).toBe(true);
  });

  it('is refused for a viewer', () => {
    expect(canDeleteComment('viewer', READER, READER)).toBe(false);
  });

  it('is refused for somebody who is not signed in', () => {
    expect(canDeleteComment('developer', undefined, AUTHOR)).toBe(false);
  });
});

/**
 * Who may discover a secret article.
 *
 * The rule is about where the article turns up, not about what it says:
 * a secret article's body is withheld from everybody who has not asked
 * for it, whoever finds it.
 */
describe('discovering a secret article', () => {
  it('is allowed for an administrator', () => {
    expect(canDiscoverSecret('admin', READER, AUTHOR)).toBe(true);
  });

  it('is allowed for an editor', () => {
    expect(canDiscoverSecret('editor', READER, AUTHOR)).toBe(true);
  });

  it('is allowed for the author of the article', () => {
    expect(canDiscoverSecret('developer', AUTHOR, AUTHOR)).toBe(true);
  });

  it('is allowed for a viewer who wrote it', () => {
    expect(canDiscoverSecret('viewer', AUTHOR, AUTHOR)).toBe(true);
  });

  it('is refused for a developer who did not write it', () => {
    expect(canDiscoverSecret('developer', READER, AUTHOR)).toBe(false);
  });

  it('is refused for a viewer who did not write it', () => {
    expect(canDiscoverSecret('viewer', READER, AUTHOR)).toBe(false);
  });

  it('is refused for somebody who is not signed in', () => {
    expect(canDiscoverSecret('developer', undefined, AUTHOR)).toBe(false);
  });

  it('is refused for somebody whose role is not known', () => {
    expect(canDiscoverSecret(undefined, READER, AUTHOR)).toBe(false);
  });
});

/**
 * Which classifications a filter may name.
 *
 * The three that describe how an article is handled are open to every
 * reader. `secret` is not: a secret article is discoverable by a curator
 * and by its own author, and a filter is a way to ask the knowledge base
 * a question about itself rather than a way to narrow to your own
 * articles. So the secret articles are a filter for the curators.
 */
describe('filtering by a classification', () => {
  it('offers the three handling classifications to a developer', () => {
    expect(filterableClassifications('developer')).toEqual([
      'general_knowledge',
      'client_internal',
      'client_confidential',
    ]);
  });

  it('offers the secret classification to an editor', () => {
    expect(filterableClassifications('editor')).toContain('secret');
  });

  it('offers the secret classification to an administrator', () => {
    expect(filterableClassifications('admin')).toContain('secret');
  });

  it('does not offer the secret classification to a viewer', () => {
    expect(filterableClassifications('viewer')).not.toContain('secret');
  });

  it('does not offer the secret classification to somebody who is not signed in', () => {
    expect(filterableClassifications(undefined)).not.toContain('secret');
  });
});

/**
 * Who may lower an article's classification.
 *
 * Raising one is free to anybody who can write. Lowering one is a
 * curator's decision, and the curators are the editors and the
 * administrators.
 */
describe('lowering a classification', () => {
  it('is allowed for an administrator', () => {
    expect(canDeEscalateClassification('admin')).toBe(true);
  });

  it('is allowed for an editor', () => {
    expect(canDeEscalateClassification('editor')).toBe(true);
  });

  it('is refused for a developer', () => {
    expect(canDeEscalateClassification('developer')).toBe(false);
  });

  it('is refused for a viewer', () => {
    expect(canDeEscalateClassification('viewer')).toBe(false);
  });

  it('is refused for somebody who is not signed in', () => {
    expect(canDeEscalateClassification(undefined)).toBe(false);
  });
});
