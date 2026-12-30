import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Invalidate a list of query keys.
 *
 * Most mutations change more than one thing (deleting a client also
 * changes the project list), so the keys that a mutation touches are
 * written down together instead of one `invalidateQueries` call per key.
 *
 * Named `invalidate` rather than `invalidateQueries` so it does not
 * shadow React Query's own function at the call site: the two do the
 * same thing, and the difference is that this one takes a list.
 */
export function invalidate(queryClient: QueryClient, queryKeys: readonly QueryKey[]): void {
  for (const queryKey of queryKeys) {
    void queryClient.invalidateQueries({ queryKey });
  }
}
