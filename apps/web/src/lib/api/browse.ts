import type { ArticleSummary, BrowseTree } from '@iqz-kb/shared';
import { get } from './request';

/**
 * The browse view: the client → project → articles tree.
 *
 * The shape of the knowledge base comes first and the articles follow, a
 * page at a time. The other way round (every article, then the tree
 * built out of them) meant the view cost the whole knowledge base to
 * draw.
 */
export interface BrowseGroupFilter {
  /** A project. Its articles, and only its articles. */
  projectId?: string;
  /** A client, with no project: the articles that belong to no project. */
  clientId?: string;
}

export const browseApi = {
  /** The clients, the projects under them, and how much each holds. */
  browseTree: () => get<BrowseTree>('/browse'),

  /** A page of one group's articles. */
  browseArticles: (filter: BrowseGroupFilter, limit: number, offset: number) =>
    get<ArticleSummary[]>('/browse/articles', {
      clientId: filter.clientId,
      projectId: filter.projectId,
      limit,
      offset,
    }),
};
