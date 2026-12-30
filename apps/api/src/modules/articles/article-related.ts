import { RELATED_DEFAULTS, type RelatedReason } from '@iqz-kb/shared';

/**
 * How two articles are alike.
 *
 * The numbers come from the database, which is where the comparison
 * happens: the trigram similarity of the two error fragments and of the
 * two titles, and whether the two error fingerprints are the same.
 *
 * The three signals are the ones the search already uses, and they are
 * used here in the order of their strength. The fingerprint says the
 * error is the same error, because it is a hash of the exception class
 * and the top three frames. The fragment says the error is the same
 * error seen from somewhere else, because it is the line that says what
 * went wrong. The title says the problem is the same problem, in
 * different words.
 */
interface RelatedSignal {
  /** The fingerprints are the same: the same error, verbatim. */
  fingerprintMatch: boolean;
  /** How alike the two error fragments are, from 0 to 1. */
  fragmentSimilarity: number;
  /** How alike the two titles are, from 0 to 1. */
  titleSimilarity: number;
}

/** What the signals amount to. */
export interface RelatedVerdict {
  /** Why the article is listed. */
  reason: RelatedReason;
  /** How close the match is, from 0 to 1. */
  score: number;
}

/**
 * Read the signals as a verdict.
 *
 * `null` means the two articles are not related enough to list, which is
 * the answer for a pair that shares nothing but a word.
 *
 * The score is the average of the two similarities, because the two are
 * not on the same scale and neither is worth more than the other: a
 * matching error with a different title and a different error with the
 * same title are both a good match for a reader. An exact fingerprint
 * match is 1 whatever the similarities say, because it is not a
 * similarity at all.
 */
export function relatedVerdict(signal: RelatedSignal): RelatedVerdict | null {
  if (signal.fingerprintMatch) {
    return { reason: 'same_signature', score: 1 };
  }

  const score = (signal.fragmentSimilarity + signal.titleSimilarity) / 2;

  /**
   * The fragment is read before the title.
   *
   * Both can clear their floor at once, and then the fragment is the one
   * that says more: two articles with the same error message are about
   * the same failure even when their titles are worded differently.
   */
  if (signal.fragmentSimilarity >= RELATED_DEFAULTS.fragmentFloor) {
    return { reason: 'similar_signature', score };
  }

  if (signal.titleSimilarity >= RELATED_DEFAULTS.titleFloor) {
    return { reason: 'similar_title', score };
  }

  return null;
}
