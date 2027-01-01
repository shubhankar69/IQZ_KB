/**
 * The version scope of an article: the versions a fix was verified against.
 *
 * It is a list, and it is *stored* as one: comma separated. That is what
 * a person types into a text field, and it is what they expect to find
 * in the box when they come back to change it.
 *
 * It is *shown* with a middle dot. The version scope sits in a line of
 * metadata set small, and "Spring Boot 3.2.x, Hibernate 6.4, Postgres
 * 15" is a lot of commas to read in one line: the dot separates the
 * parts without carrying a comma's weight.
 *
 * Both forms come out of one list, so the two can never disagree about
 * what the article was verified against.
 */

/**
 * How long an article may go untouched before it is called stale.
 *
 * A year and a half. It is the age at which the hint appears on the
 * article page, and the dashboard's "stale" list is built from the same
 * number, so the two cannot disagree about which articles have been
 * left alone too long.
 */
export const STALE_AFTER_DAYS = 540;

/** The separator the value is stored with. */
const STORED_SEPARATOR = ', ';

/** The separator the value is displayed with. */
const DISPLAY_SEPARATOR = ' · ';

/**
 * The parts of a version scope.
 *
 * Both separators are accepted on the way in. The value used to be
 * stored with the dot, and a person who copies one out of a rendered
 * page brings the dot with them.
 */
function parts(value: string | null | undefined): string[] {
  if (!value) return [];

  return value
    .split(/[,·]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * The canonical form of a version scope: comma separated.
 *
 * `null` for nothing: an article with no version scope has none, rather
 * than an empty string that has to be told apart from one.
 */
export function parseVersionScope(value: string | null | undefined): string | null {
  const list = parts(value);
  return list.length > 0 ? list.join(STORED_SEPARATOR) : null;
}

/**
 * The display form of a version scope: separated by a middle dot.
 */
export function formatVersionScope(value: string | null | undefined): string {
  return parts(value).join(DISPLAY_SEPARATOR);
}
