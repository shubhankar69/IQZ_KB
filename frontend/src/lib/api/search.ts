import type { DataClassification, SearchableStatus, SearchResponse } from '../../shared';
import { get } from './request';

interface SearchParams {
  q?: string;
  clientId?: string;
  projectId?: string;
  tags?: string[];
  status?: SearchableStatus;
  classification?: DataClassification;
  page?: number;
}

/**
 * Search.
 */
export const searchApi = {
  search: (query: SearchParams) =>
    get<SearchResponse>('/search', {
      q: query.q,
      clientId: query.clientId,
      projectId: query.projectId,
      tags: query.tags?.length ? query.tags.join(',') : undefined,
      status: query.status,
      classification: query.classification,
      page: query.page && query.page > 1 ? query.page : undefined,
    }),
};
