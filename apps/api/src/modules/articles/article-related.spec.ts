import { describe, expect, it } from 'vitest';
import { RELATED_DEFAULTS } from '@iqz-kb/shared';
import { relatedVerdict } from './article-related';

/**
 * What counts as related.
 *
 * The rule under test is the one that decides which articles are listed
 * under an article: the same error, the same error seen from somewhere
 * else, or the same problem in different words.
 *
 * The failure this guards against is a list that is wrong in the
 * expensive direction. A list with too few articles in it is a missed
 * answer. A list with too many is a page of noise, and a reader who
 * cannot tell the articles about their error from the articles about
 * somebody else's stops reading the list at all.
 */
describe('the related verdict', () => {
  it('calls an exact fingerprint match the same error, verbatim', () => {
    const verdict = relatedVerdict({
      fingerprintMatch: true,
      fragmentSimilarity: 0.4,
      titleSimilarity: 0.3,
    });

    expect(verdict).toEqual({ reason: 'same_signature', score: 1 });
  });

  it('does not let the similarities lower an exact fingerprint match', () => {
    const verdict = relatedVerdict({
      fingerprintMatch: true,
      fragmentSimilarity: 0,
      titleSimilarity: 0,
    });

    expect(verdict?.reason).toBe('same_signature');
    expect(verdict?.score).toBe(1);
  });

  it('calls a close error fragment the same error', () => {
    const verdict = relatedVerdict({
      fingerprintMatch: false,
      fragmentSimilarity: 0.8,
      titleSimilarity: 0.4,
    });

    expect(verdict?.reason).toBe('similar_signature');
  });

  it('calls a close title the same problem', () => {
    const verdict = relatedVerdict({
      fingerprintMatch: false,
      fragmentSimilarity: 0.2,
      titleSimilarity: 0.9,
    });

    expect(verdict?.reason).toBe('similar_title');
  });

  it('prefers the error fragment when both signals are close', () => {
    const verdict = relatedVerdict({
      fingerprintMatch: false,
      fragmentSimilarity: 0.6,
      titleSimilarity: 0.9,
    });

    expect(verdict?.reason).toBe('similar_signature');
  });

  it('says nothing about a pair that shares nothing', () => {
    const verdict = relatedVerdict({
      fingerprintMatch: false,
      fragmentSimilarity: 0.1,
      titleSimilarity: 0.2,
    });

    expect(verdict).toBeNull();
  });

  it('scores a match on both signals together', () => {
    const verdict = relatedVerdict({
      fingerprintMatch: false,
      fragmentSimilarity: 0.8,
      titleSimilarity: 0.6,
    });

    expect(verdict?.score).toBeCloseTo(0.7);
  });

  it('holds the floors', () => {
    const onFragmentFloor = relatedVerdict({
      fingerprintMatch: false,
      fragmentSimilarity: RELATED_DEFAULTS.fragmentFloor,
      titleSimilarity: 0,
    });

    const underFragmentFloor = relatedVerdict({
      fingerprintMatch: false,
      fragmentSimilarity: RELATED_DEFAULTS.fragmentFloor - 0.01,
      titleSimilarity: 0,
    });

    expect(onFragmentFloor?.reason).toBe('similar_signature');
    expect(underFragmentFloor).toBeNull();
  });
});
