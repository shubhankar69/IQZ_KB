/**
 * The rate limits.
 *
 * Nothing else about a request is bounded, so without a limit on how often
 * a request may be made, the rate at which the server is worked is chosen
 * entirely by the caller. That matters most for the routes that are
 * expensive: a search reads the whole article corpus, a tag detection
 * resolves thousands of candidates one at a time, and a caller who runs
 * one of them in a loop decides how much database time the service spends.
 *
 * The limits are per user rather than per address, because the token
 * already says who the caller is and an address says nothing: a whole
 * office behind one gateway is one caller, and a script is one caller
 * however many addresses it uses.
 *
 * There are two tiers, and neither answers the question on its own. A
 * limit per route says how often one route may be used, and a caller who
 * spreads the same work over forty routes is not stopped by any of them.
 * The overall limit says how much of the API one caller may use in
 * total, which is the number that actually bounds the work the server
 * does. So every request is counted twice: once against the route it
 * used, and once against the caller's whole allowance.
 *
 * The application holds no numbers. The limits are read from the
 * environment, so a deployment states them there, and this file is the
 * contract: the names of the limits, and the variable that sets each one.
 */
export const RATE_LIMIT_NAMES = [
  /**
   * The window every limit is counted over, in seconds.
   */
  'windowSeconds',
  /**
   * Everything one caller may ask for, in total, in the window.
   *
   * A page of the SPA is a handful of requests, so a person browsing the
   * knowledge base never comes near this. A script does, and that is the
   * point: the number is high enough to be invisible to a reader and low
   * enough to bound the damage of a loop.
   */
  'overall',
  /**
   * Any one route, in the window.
   *
   * The default for a route that is not named below. It is a ceiling for
   * the cheap reads as well as the expensive ones, because a cheap read
   * that is called in a loop is a cheap way to keep the event loop busy.
   */
  'route',
  /**
   * A search.
   *
   * The most expensive thing the API does: it reads the whole article
   * corpus, ranks it, and writes a row of analytics for every call.
   */
  'search',
  /**
   * Tag detection.
   *
   * The text is scanned for exception names and every candidate that is
   * found is resolved against the taxonomy, one query at a time. The
   * number of candidates is the caller's to choose, so the number of
   * calls is too.
   */
  'detect',
  /**
   * The near-duplicate worklist.
   *
   * A full similarity sort over the canonical tags, once for every
   * free-form tag in the system. It grows with the taxonomy, and it is
   * the curator's list rather than a reader's.
   */
  'nearDuplicates',
  /**
   * The duplicate check.
   *
   * It compares a candidate against the corpus, which is the same work a
   * search does, so it is limited like one.
   */
  'duplicateCheck',
  /**
   * A comment.
   *
   * A comment is cheap to write and expensive to keep: the thread is
   * read whole, by everybody, for as long as the article exists.
   */
  'comment',
  /**
   * Writing an article.
   *
   * A write is a transaction, a revision and an audit row, so the cost
   * is in the database rather than in the CPU.
   */
  'articleWrite',
  /**
   * An attachment.
   *
   * The object goes to storage, and the row and its extracted text go to
   * the database. The bytes are the caller's to choose.
   */
  'attachmentWrite',
  /**
   * An administrative change.
   *
   * These routes change who may do what, so they are the ones a person
   * uses least and a script should use least of all.
   */
  'adminWrite',
  /**
   * The health routes.
   *
   * The liveness and readiness routes are called by the deployment
   * rather than by a caller, and a deployment's own probes must never be
   * the reason the fleet is taken out of rotation. So the health routes
   * have an allowance of their own, well above what a fleet of probes
   * makes, and they are not counted against the allowance of whoever is
   * behind the same address.
   *
   * The number is a bound rather than an absence of one: the readiness
   * route asks the database a question, and a public route that asks a
   * question an unlimited number of times is a way to keep the
   * connection pool busy.
   */
  'health',
  /**
   * A rejected credential.
   *
   * The other limits bound the work a caller may ask for, and they are
   * counted per user, so they need a user. A request whose bearer token
   * is refused has no user: the token named nobody, or named somebody
   * who is not the caller. Those requests are counted against the
   * address instead, and this is the number of them one address may make
   * before the API stops trying to verify them.
   *
   * The reason it is a separate limit rather than the general one: a
   * refused token is the one request that costs the server real work
   * before it is answered. Verifying a signature is not cheap, and a
   * caller who sends a thousand bad tokens in a minute is asking for a
   * thousand verifications whether or not anybody is reading the answers.
   */
  'authenticationFailure',
] as const;

/**
 * The name of a limit.
 */
export type RateLimitName = (typeof RATE_LIMIT_NAMES)[number];

/**
 * The limits in force.
 */
export type RateLimits = Record<RateLimitName, number>;

/**
 * The environment variable that sets a limit.
 *
 * The name of the limit and the name of the variable are one thing in two
 * spellings, so one is derived from the other rather than both being
 * written out and left to agree.
 */
export function rateLimitEnvName(name: RateLimitName): string {
  return `RATE_LIMIT_${name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()}`;
}
