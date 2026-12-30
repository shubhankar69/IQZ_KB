import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { queryKeys } from '../query-keys';
import type { BrowseGroupFilter } from '../api/browse';

/**
 * The shape of the knowledge base.
 *
 * The clients, the projects under them, and how much each holds, with
 * no articles in it. It is a small answer whatever the size of the
 * knowledge base, and the articles are fetched per group from here.
 */
export function useBrowseTree() {
  return useQuery({
    queryKey: queryKeys.browse(),
    queryFn: () => api.browseTree(),
    staleTime: 30_000,
  });
}

/**
 * A page of one group's articles.
 *
 * The group is the client's, the project's, or (with neither) the
 * articles that belong to no client at all.
 *
 * There is no placeholder here. The pages of a group are added together,
 * and a placeholder would put the page that was already fetched in the
 * place of the one being fetched, so the group's articles would be
 * counted twice.
 */
export function useBrowseArticles(filter: BrowseGroupFilter, limit: number, offset = 0) {
  return useQuery({
    queryKey: [...queryKeys.browseArticles(filter), limit, offset],
    queryFn: () => api.browseArticles(filter, limit, offset),
    staleTime: 30_000,
  });
}
