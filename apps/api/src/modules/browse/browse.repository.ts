import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { ArticleSelect, Database } from '../../db/types';
import { withUser } from '../../db/database';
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
  constructor(private readonly db: Kysely<Database>) {}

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
    return withUser(this.db, user.id, async (trx) => {
      const clients = await trx
        .selectFrom('clients')
        .where('clients.deleted_at', 'is', null)
        .select(['id', 'slug', 'name', 'description'])
        .orderBy('name')
        .execute();

      const projects = await trx
        .selectFrom('projects')
        .where('projects.deleted_at', 'is', null)
        .select(['id', 'client_id', 'name'])
        .execute();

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
      let countsQuery = trx
        .selectFrom('articles')
        .where('articles.deleted_at', 'is', null)
        .where('articles.status', 'in', [...BROWSE_STATUSES])
        .select(['client_id', 'project_id'])
        .select((eb) => eb.fn.countAll().as('n'))
        .groupBy(['client_id', 'project_id']);

      if (!seesEverySecret(user)) {
        countsQuery = countsQuery.where(secretScopePredicate(user));
      }

      const counts = await countsQuery.execute();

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
    return withUser(this.db, user.id, (trx) => {
      let query = trx
        .selectFrom('articles')
        .where('articles.deleted_at', 'is', null)
        .where('articles.status', 'in', [...BROWSE_STATUSES])
        .selectAll()
        .orderBy('articles.updated_at', 'desc')
        .orderBy('articles.id', 'desc')
        .limit(limit)
        .offset(offset);

      /**
       * The secret articles in this group are the ones this reader may
       * discover: every one of them for a curator, and their own for an
       * author. A reader who may not discover one does not see it in the
       * tree either, so the tree and the group listing agree.
       */
      if (!seesEverySecret(user)) {
        query = query.where(secretScopePredicate(user));
      }

      if (filter.projectId !== undefined) {
        query = query.where('articles.project_id', '=', filter.projectId);
      } else if (filter.clientId !== undefined) {
        query = query
          .where('articles.client_id', '=', filter.clientId)
          .where('articles.project_id', 'is', null);
      } else {
        query = query.where('articles.client_id', 'is', null);
      }

      return query.execute();
    });
  }
}
