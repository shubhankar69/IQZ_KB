/**
 * Text primitives shared by the API and the SPA.
 *
 * These exist because the same handful of string transformations were being
 * written out in three places: the tag detector, the article slugger, and
 * a uuid check in the articles service. Each copy was a chance to drift:
 * two slugifiers that disagree produce two tags for one concept, and a
 * uuid check that disagrees with the database's turns a missing article into
 * a database error instead of a 404.
 */

/**
 * The longest a slug may be.
 *
 * `slugify` cuts at this length so a slug stays within the column width
 * the schema declares, so a slug longer than this is not one this system
 * made.
 */
export const SLUG_MAX_LENGTH = 60;

/**
 * Turn free text into a url-safe slug.
 *
 * Lowercased, non-alphanumeric runs collapsed to a single dash, no leading
 * or trailing dash, and capped at 60 characters so it stays within the
 * column width the schema declares.
 *
 * The cut comes before the ends are trimmed, and not after, because a
 * cut that lands on a dash would otherwise leave a slug ending in one.
 * A slug that ends in a dash is not a slug, and nothing downstream knows
 * how to spell one.
 */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/^-+|-+$/g, '');
}

/**
 * The shape of a slug.
 *
 * Lowercase alphanumeric words joined by single dashes, which is what
 * `slugify` produces and what the tag table stores. Anything else was
 * not made by `slugify`, so a caller that sends it is not naming a tag.
 */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Whether a string is a slug.
 *
 * The shape and the length, because both are properties of a slug: a
 * slug is made by `slugify`, and `slugify` will not make one longer than
 * `SLUG_MAX_LENGTH`.
 */
export function isSlug(value: string): boolean {
  return value.length <= SLUG_MAX_LENGTH && SLUG_PATTERN.test(value);
}

/**
 * Turn a slug back into something readable.
 *
 * `spring-boot` becomes `Spring Boot`. Used when a tag is created without
 * an explicit display name.
 */
export function displayNameFor(slug: string): string {
  return slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Whether a string is a uuid.
 *
 * Articles are addressed by slug in the URL but by id in their
 * sub-resources, so a reference has to be tested before it is used as an
 * id. Comparing a `uuid` column against a slug makes Postgres attempt to
 * parse the slug as a uuid and fail, so the test happens first.
 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/**
 * A count with its noun, pluralised correctly.
 *
 * "1 article" and "0 articles" are easy to get wrong by hand, and the
 * wrong version reads as a bug to whoever sees it. The irregular case
 * ("1 search", "2 searches") is passed in, because English does not
 * offer a rule that covers it.
 */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
