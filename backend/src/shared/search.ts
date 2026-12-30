import { SLUG_MAX_LENGTH } from './text';

/**
 * Search tuning constants.
 *
 * These are starting values, not findings. The *shape* of the formula is
 * deliberate (text relevance dominates, an exact fingerprint match is a
 * strong signal, and the verification rate separates a proven fix from a
 * plausible one), but the individual weights need tuning against real
 * queries from the team.
 *
 * Keep them here, not hardcoded in SQL, so they can be adjusted without a
 * migration.
 */
export const RANKING_WEIGHTS = {
  /** Weighted text relevance from `ts_rank_cd`. */
  textRank: 0.45,
  /** Binary: the fingerprint matched exactly. */
  fingerprintExact: 0.25,
  /** Share of verifications that reported the fix worked. */
  verificationRate: 0.15,
  /** Recency decay. */
  recency: 0.1,
  /** Popularity from impression clicks. */
  popularity: 0.05,
} as const;

/** Multiplicative penalties, applied after the weighted sum. */
export const RANKING_PENALTIES = {
  /** An article flagged as outdated is demoted but still reachable. */
  outdated: 0.5,
} as const;

/**
 * The statuses a search may be narrowed to.
 *
 * A search reads the knowledge base: the published articles and the
 * outdated ones that are still in it. A draft and an archived article are
 * not in a search at all, so there is nothing to narrow to.
 */
export const SEARCHABLE_STATUSES = ['published', 'outdated'] as const;
export type SearchableStatus = (typeof SEARCHABLE_STATUSES)[number];

/** Recency half-life, in days. */
export const RECENCY_HALF_LIFE_DAYS = 548;

/**
 * How many impressions count as "every impression was clicked".
 *
 * Popularity is a *rate* (the share of the times an article was shown
 * that somebody opened it), not a raw count of clicks. A raw count is
 * unbounded: an article that has been shown a thousand times and clicked
 * ten times would score higher than one shown ten times and clicked five,
 * even though the second is the better answer. A rate is bounded by one,
 * so it cannot outgrow the terms it is added to.
 *
 * The floor keeps the ratio meaningful when there are few impressions: an
 * article shown once and clicked once is not more popular than one shown
 * twice and clicked once, it is just less well observed.
 */
export const POPULARITY_MIN_IMPRESSIONS = 5;

/** Trigram similarity threshold for "possible duplicate" detection. */
export const DUPLICATE_SIMILARITY_THRESHOLD = 0.35;

/**
 * Threshold above which a newly created free-form tag is considered a
 * near-duplicate of a canonical tag and the canonical one is suggested
 * instead. Guards against `springboot` / `spring-boot` drift.
 */
export const TAG_SIMILARITY_SUGGEST_THRESHOLD = 0.85;

/**
 * Threshold for the *curator's* near-duplicate list.
 *
 * Lower than the suggestion threshold on purpose. The suggestion is shown
 * to an author while they write, where a false positive interrupts them;
 * this is the list a curator works through, where a borderline pair is
 * exactly the thing worth looking at. The two thresholds answer different
 * questions, so they are different numbers, but they are thresholds of
 * the same kind, and they belong together rather than one living in a
 * service file and the other in the shared package.
 */
export const TAG_NEAR_DUPLICATE_THRESHOLD = 0.5;

export const SEARCH_DEFAULTS = {
  pageSize: 20,
  /** Trigram similarity floor for matching against a raw error signature. */
  signatureSimilarityFloor: 0.3,
  /**
   * Longest query the API accepts, in characters.
   *
   * A stack trace is long but not this long, and the search log keeps at
   * most this many characters of a query anyway, so anything beyond it is
   * work the database does that nothing downstream can use. The cap is
   * here so the request and the log cannot drift apart.
   */
  maxQueryLength: 5000,
  /**
   * Most tags one search may filter by.
   *
   * Each tag is resolved to an id and joined into the query, so the count
   * is the cost of a search. Twenty is far more than a person picks in the
   * facet panel; a client that wants more is not a person.
   */
  maxTags: 20,
  /**
   * The longest a tag slug may be in a search filter.
   *
   * A tag slug is made by `slugify`, which caps it at the width the
   * schema declares, so a longer one is not a slug this system produced.
   * The count of tags was bounded and the tags themselves were not: the
   * slugs are written into the search log as jsonb, so twenty of them
   * at eight kilobytes each is a hundred and sixty kilobytes per
   * request, in a table nothing ever rewrites.
   */
  maxTagSlugLength: SLUG_MAX_LENGTH,
  /**
   * The deepest page a search may ask for.
   *
   * Every page past the first is paid for by the database walking further
   * into the result set, and the cost is not the caller's to decide. Fifty
   * pages of twenty rows is a thousand results deep, which is further than
   * anybody scrolls.
   */
  maxPage: 50,
} as const;
