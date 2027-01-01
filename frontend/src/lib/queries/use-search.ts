import { useQuery } from '@tanstack/react-query';
import type { SearchFilters } from '../../shared';
import { api } from '../api';
import { queryKeys } from '../query-keys';

interface SearchQuery extends SearchFilters {
  q: string;
  page?: number;
}

/**
 * A search.
 *
 * The whole query is part of the cache key, so two searches with
 * different filters do not overwrite one another in the cache.
 */
export function useSearch(query: SearchQuery, enabled = true) {
  return useQuery({
    queryKey: queryKeys.search(query as unknown as Record<string, unknown>),
    queryFn: () =>
      api.search({
        q: query.q,
        clientId: query.clientId,
        projectId: query.projectId,
        tags: query.tags,
        status: query.status,
        classification: query.classification,
        page: query.page,
      }),
    enabled,
  });
}
