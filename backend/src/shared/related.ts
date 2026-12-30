/**
 * The related articles.
 *
 * A knowledge base earns its keep when one article leads to the next. The
 * search already knows how to match an error to an article; the related
 * list is the same matching, run from the article rather than from a query
 * box, so a reader who has just read the fix is shown the other articles
 * about the same failure without having to ask for them again.
 *
 * The signals are the search's own signals: the fingerprint says the error
 * is the same error, and the trigram says it is nearly the same error.
 * The floors live here, next to the search's, because a reader who sees
 * three articles under an article and a reader who searches for the same
 * thing should be looking at the same set.
 */

/**
 * How an article is related to the one it is listed under.
 *
 * The order is the order of strength: the fingerprint is the same error
 * verbatim, the fragment is the same error with the frames in a different
 * place, and the title is the same problem in different words.
 */
export type RelatedReason = 'same_signature' | 'similar_signature' | 'similar_title';

/** How each reason is written for a person to read. */
export const RELATED_REASON_LABELS: Record<RelatedReason, string> = {
  same_signature: 'Same error signature',
  similar_signature: 'Similar error',
  similar_title: 'Same problem',
};

export const RELATED_DEFAULTS = {
  /** How many related articles one article lists. */
  limit: 6,
  /** The most a caller may ask for. */
  maxLimit: 12,
  /**
   * The trigram similarity two error fragments have to reach before the
   * article is listed.
   *
   * A fragment is the line that names the exception and says what went
   * wrong, so two articles that share one are about the same failure even
   * when the frames differ. The floor is high because a low one admits
   * every article that mentions an exception at all.
   */
  fragmentFloor: 0.45,
  /**
   * The trigram similarity two titles have to reach before the article is
   * listed.
   *
   * The title is the weakest of the three signals, and the floor is the
   * highest, for the same reason: "Connection pool exhausted" and
   * "Connection pool exhaustion" are the same problem, and almost nothing
   * else is that alike.
   */
  titleFloor: 0.5,
} as const;

/**
 * How many related articles a request asks for.
 *
 * A limit that is not a number is not a limit: the caller gets the
 * ordinary number rather than an error, because the list is a reading
 * convenience and not a contract. A limit above the cap is the cap.
 */
export function relatedLimit(requested?: number): number {
  if (requested === undefined || !Number.isFinite(requested) || requested <= 0) {
    return RELATED_DEFAULTS.limit;
  }
  return Math.min(Math.floor(requested), RELATED_DEFAULTS.maxLimit);
}
