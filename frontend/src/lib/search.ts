/**
 * Filtering a list that is already on the page.
 *
 * The admin console's lists are loaded whole, so the search runs in the
 * browser. The rule is the simple one: a row matches when the term is
 * somewhere in one of its text fields, case aside.
 */

/**
 * Whether any of the given values contains the term.
 *
 * An empty term matches everything: a list with no search on it is not
 * an empty list.
 */
export function matchesTerm(
  term: string,
  ...values: (string | null | undefined)[]
): boolean {
  const needle = term.trim().toLowerCase();
  if (!needle) return true;

  return values.some((value) => (value ?? '').toLowerCase().includes(needle));
}
