import { clampLimit, clampOffset, PAGINATION } from './pagination';

/**
 * Query parameters.
 *
 * Every value that arrives as a query string is a string until somebody
 * says otherwise, and the ways it can be wrong are the same everywhere: it
 * is not a number, it is a number that is too large, it is a number that
 * is negative, or it is a uuid-shaped string that is not a uuid.
 *
 * Left to each controller, each one decides what to do about those, and
 * they do not all decide the same thing. The failures are 500s rather than
 * 400s, because the bad value reaches Postgres as a parameter and Postgres
 * is the one that rejects it: `invalid input syntax for type uuid`,
 * `LIMIT must not be negative`, `invalid input value for enum`.
 *
 * So the parsing lives here, once, and every controller uses it.
 */

/**
 * A query parameter as a number, or `undefined` when there is not one.
 *
 * A value that is not a number is not a number: `NaN` reaching a `LIMIT`
 * is a 500 for something the caller got wrong.
 */
export function numberParam(value?: string): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * A query parameter as a page number, counting from one.
 *
 * A page below one is a page before the first, which is the first page.
 * A page past the ceiling is a page the server is not going to walk to.
 */
export function pageParam(value?: string, max: number = PAGINATION.maxPage): number {
  const parsed = numberParam(value);
  if (parsed === undefined) return 1;
  return Math.min(Math.max(1, Math.floor(parsed)), max);
}

/**
 * A query parameter as a limit, within the shared cap.
 */
export function limitParam(value?: string, max?: number): number {
  return clampLimit(numberParam(value), max);
}

/**
 * A query parameter as an offset, never negative.
 */
export function offsetParam(value?: string): number {
  return clampOffset(numberParam(value));
}

/**
 * A query parameter as a value from a closed set.
 *
 * `undefined` when there is no value, and `undefined` when the value is
 * not one of the allowed ones: a caller that asks for something the
 * system does not have is not to be given the nearest thing it does
 * have. The controller decides what to do about that, and it refuses
 * the request rather than answering a different question than the one
 * that was asked.
 */
export function enumParam<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
): T | undefined {
  if (value === undefined || value.trim() === '') return undefined;

  const trimmed = value.trim().toLowerCase();

  return allowed.find((entry) => entry === trimmed);
}
