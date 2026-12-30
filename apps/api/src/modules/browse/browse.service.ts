import { Injectable } from '@nestjs/common';
import type { ArticleSummary, BrowseClient, BrowseGroup, BrowseTree } from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { TagsService } from '../tags/tags.service';
import { ArticleVerificationCountsService } from '../articles/article-verification-counts.service';
import { toArticleSummary } from '../articles/article.mapper';
import { NO_VERIFICATIONS } from '../articles/article.types';
import { BrowseRepository, type BrowseGroupFilter } from './browse.repository';

/**
 * The browse view.
 *
 * The client → project → articles tree. It is the other way into the
 * knowledge base for a developer who knows which client the problem came
 * from, rather than what the error was.
 *
 * The shape of the base comes first and the articles follow, a page at a
 * time. The other way round (every article, then the tree built out of
 * them) meant the view cost the whole knowledge base to draw, and the view
 * is where somebody goes to find one client's issues, not to read every
 * article there is.
 */
@Injectable()
export class BrowseService {
  constructor(
    private readonly browse: BrowseRepository,
    private readonly tags: TagsService,
    private readonly counts: ArticleVerificationCountsService,
  ) {}

  /**
   * The shape of the knowledge base: the clients, the projects under
   * them, and how much each holds.
   */
  async tree(user: AuthenticatedUser): Promise<BrowseTree> {
    const { clients: clientRows, projects: projectRows, counts: countRows } =
      await this.browse.tree(user);

    /**
     * The counts, keyed by the group they belong to.
     *
     * A group is a client and a project. The two cases where one of them
     * is missing are groups of their own: a client's own articles, and
     * the articles that belong to no client at all.
     */
    const countFor = (clientId: string | null, projectId: string | null) => {
      const row = countRows.find(
        (entry) => entry.client_id === clientId && entry.project_id === projectId,
      );
      return row ? Number(row.n) : 0;
    };

    const clients: BrowseClient[] = clientRows.map((client) => {
      const groups: BrowseGroup[] = [];

      // The client's own articles: the ones that belong to no project.
      const own = countFor(client.id, null);
      if (own > 0) {
        groups.push({ projectId: null, name: 'Client-wide', articleCount: own });
      }

      for (const project of projectRows.filter((p) => p.client_id === client.id)) {
        const n = countFor(client.id, project.id);
        if (n > 0) {
          groups.push({ projectId: project.id, name: project.name, articleCount: n });
        }
      }

      return {
        id: client.id,
        slug: client.slug,
        name: client.name,
        description: client.description,
        articleCount: groups.reduce((total, group) => total + group.articleCount, 0),
        groups,
      };
    });

    const crossClient = countFor(null, null);

    return { clients, crossClient: { articleCount: crossClient } };
  }

  /**
   * A page of one group's articles.
   */
  async articles(
    user: AuthenticatedUser,
    filter: BrowseGroupFilter,
    limit: number,
    offset: number,
  ): Promise<ArticleSummary[]> {
    const rows = await this.browse.articles(user, filter, limit, offset);

    const ids = rows.map((row) => row.id);
    const [tagsByArticle, countsByArticle] = await Promise.all([
      this.tags.forArticles(ids),
      this.counts.forArticles(user, ids),
    ]);

    return rows.map((row) =>
      toArticleSummary(
        row,
        tagsByArticle.get(row.id) ?? [],
        countsByArticle.get(row.id) ?? { ...NO_VERIFICATIONS },
      ),
    );
  }
}
