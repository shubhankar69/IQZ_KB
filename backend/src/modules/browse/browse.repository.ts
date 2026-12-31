import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { ArticleSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { articleScope, clientScope, projectScope } from '../../db/visibility';
import { seesEverySecret, secretScopePredicate } from '../articles/secret-visibility';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The statuses that are in the knowledge base.
 *
 * The published ones and the outdated ones: an outdated article is still
 * in the base (a search returns it, marked as stale) and the drafts are
 * not (they have their own place) and the archived ones are out of it
 * deliberately.
 */
const BROWSE_STATUSES = ['published', 'outdated'] as const;

/** Which group of articles a page belongs to. */
export interface BrowseGroupFilter {
  /** A project. Its articles, and only its articles. */
  projectId?: string;
  /**
   * A client, with no project.
   *
   * The client's own articles: the ones that belong to no project. With
   * neither a client nor a project, the articles that belong to no
   * client at all.
   */
  clientId?: string;
}

/**
 * Data access for the browse view.
 *
 * The browse view spans three tables (clients, projects and articles) so
 * it has a repository of its own rather than borrowing one from each of
 * them. It reads the shape of the knowledge base and a page of one
 * group's articles; it decides nothing.
 */
@Injectable()
export class BrowseRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The shape of the knowledge base: the clients, the projects under
   * them, and how much each holds.
   *
   * One transaction, so the counts and the names cannot be from two
   * different moments. The counts are the articles in the knowledge base
   * (published and outdated) and not every article that happens to name
   * the client, which is a different number and answers a different question.
   */
  async tree(user: AuthenticatedUser): Promise<{
    clients: Array<{ id: string; slug: string; name: string; description: string }>;
    projects: Array<{ id: string; client_id: string; name: string }>;
    counts: Array<{ client_id: string | null; project_id: string | null; n: string | number | bigint }>;
  }> {
    return withUser(this.db, user.id, async (tx) => {
      const clients = await tx.clients.findMany({
        where: { deleted_at: null, AND: [clientScope(user)] },
        select: { id: true, slug: true, name: true, description: true },
        orderBy: { name: 'asc' },
      });

      const projects = await tx.projects.findMany({
        where: { deleted_at: null, AND: [projectScope(user)] },
        select: { id: true, client_id: true, name: true },
      });

      /**
       * The counts, per group.
       *
       * A group is a client and a project (and the two cases where one of them
       * is missing: a client's own articles, and the articles that belong to no
       * client at all). Grouping by the two columns gives all three, because a
       * null is a group of its own.
       *
       * The count is the number of articles this reader may discover in the
       * group, so it is the same rule the group listing applies. A secret
       * article is counted for a curator and for its own author, and is not
       * counted for anybody else: a count that included an article the
       * reader cannot open would be a count of nothing.
       */
      const where: Prisma.articlesWhereInput = {
        deleted_at: null,
        status: { in: [...BROWSE_STATUSES] },
      };

      if (!seesEverySecret(user)) {
        Object.assign(where, secretScopePredicate(user));
      }

      /**
       * The read rules of the reader.
       *
       * A count is a number about the articles in a group, and a group
       * that holds an article this reader may not see holds fewer
       * articles for them. The count and the group listing have to agree,
       * so both carry the same rule.
       */
      where.AND = [await articleScope(tx, user)];

      /**
       * The aggregate comes back under `_count` rather than as a column of
       * its own, so the row is reshaped into the shape the service above
       * reads: the two columns that name the group, and the count.
       */
      const groups = await tx.articles.groupBy({
        by: ['client_id', 'project_id'],
        where,
        _count: { _all: true },
      });

      const counts = groups.map((group) => ({
        client_id: group.client_id,
        project_id: group.project_id,
        n: group._count._all,
      }));

      return { clients, projects, counts };
    });
  }

  /**
   * A page of one group's articles, most recently touched first.
   *
   * The order is total, not just by date. A group bigger than one page
   * is read a page at a time, and two pages that are asked for at the
   * same moment have to agree on the order: otherwise the second page
   * can repeat an article the first one had, or skip one. Sorting by
   * the id as well makes the order the same every time.
   */
  async articles(
    user: AuthenticatedUser,
    filter: BrowseGroupFilter,
    limit: number,
    offset: number,
  ): Promise<ArticleSelect[]> {
    return withUser(this.db, user.id, async (tx) => {
      const where: Prisma.articlesWhereInput = {
        deleted_at: null,
        status: { in: [...BROWSE_STATUSES] },
      };

      /**
       * The secret articles in this group are the ones this reader may
       * discover: every one of them for a curator, and their own for an
       * author. A reader who may not discover one does not see it in the
       * tree either, so the tree and the group listing agree.
       */
      if (!seesEverySecret(user)) {
        Object.assign(where, secretScopePredicate(user));
      }

      /**
       * The read rules of the reader, so that the listing and the tree
       * agree about what the group holds.
       */
      where.AND = [await articleScope(tx, user)];

      if (filter.projectId !== undefined) {
        where.project_id = filter.projectId;
      } else if (filter.clientId !== undefined) {
        where.client_id = filter.clientId;
        where.project_id = null;
      } else {
        where.client_id = null;
      }

      return tx.articles.findMany({
        where,
        orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
        take: limit,
        skip: offset,
      });
    });
  }
}
