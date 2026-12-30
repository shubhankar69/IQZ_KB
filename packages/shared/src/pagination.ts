/**
 * Pagination.
 *
 * The limits live here rather than in each service because they are a
 * contract with the client: the API caps a page at 200 rows, and a client
 * that asks for more than that gets 200. Two services each clamping to
 * their own idea of the cap is how a client ends up with a page that
 * depends on which endpoint it called.
 */

export const PAGINATION = {
  /** How many rows come back when the caller does not say. */
  defaultLimit: 50,
  /** The most rows a caller may ask for. */
  maxLimit: 200,
  /**
   * The deepest page a caller may ask for.
   *
   * A page number is a multiplier: page 1,000,000 of a fifty-row page is
   * an offset of fifty million rows, and the database has to walk past
   * every one of them to get there. The cost of a page is paid by the
   * server and not by the caller, so the depth has to have a ceiling.
   *
   * It is also where the arithmetic overflows. `page=1e308` multiplied by
   * the page size is `Infinity`, which Postgres rejects, so a caller who
   * asked for a page that does not exist got a 500 instead of an answer.
   */
  maxPage: 100,
  /**
   * The furthest back a caller may page.
   *
   * The ceiling on the offset itself, for the callers that page by offset
   * rather than by page.
   */
  maxOffset: 100_000,
} as const;

/**
 * A limit that is neither absent nor absurd.
 *
 * A negative or zero limit would return nothing, which reads as "there
 * are no results" rather than "your request was wrong", so it is treated
 * as "no limit given".
 */
export function clampLimit(limit?: number, max: number = PAGINATION.maxLimit): number {
  if (limit === undefined || !Number.isFinite(limit) || limit <= 0) {
    return Math.min(PAGINATION.defaultLimit, max);
  }
  return Math.min(Math.floor(limit), max);
}

/**
 * An offset that is never negative and never past the ceiling.
 *
 * The ceiling is what stops `offset=1e308` from reaching Postgres as
 * `Infinity`, which is a 500 for something the caller got wrong.
 */
export function clampOffset(offset?: number, max: number = PAGINATION.maxOffset): number {
  if (offset === undefined || !Number.isFinite(offset) || offset <= 0) return 0;
  return Math.min(Math.floor(offset), max);
}
