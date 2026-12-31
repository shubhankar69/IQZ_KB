import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import type { ArticleSelect } from '../../db/types';
import { ArticleRepository } from './article.repository';

/**
 * Resolving an article reference to its id.
 *
 * Articles are addressed by slug in the URL, but every sub-resource
 * (verifications, comments, bookmarks) keys on the id. Something has to
 * bridge the two, and it is deliberately a service of its own with one
 * job: the modules that need it need *this*, not the whole article
 * service, and depending on the whole thing to get one string out of it
 * is how two modules end up unable to be rearranged independently.
 *
 * The lookup carries the read rules of the reader, so an article the user
 * cannot see is not found at all, which is the right answer for a slug
 * that belongs to somebody else.
 *
 * Some callers need more than the id: the discussion on an article has
 * to know how the article is classified before it can say anything, and
 * a verdict has to know who wrote the article. So the row is available
 * as well as the id, and the id is the row's own.
 */
@Injectable()
export class ArticleResolverService {
  constructor(private readonly articles: ArticleRepository) {}

  async resolveId(user: AuthenticatedUser, idOrSlug: string): Promise<string> {
    const row = await this.resolve(user, idOrSlug);
    return row.id;
  }

  /**
   * The article itself, resolved from its id or its slug.
   *
   * The row comes back whole rather than as the three fields the callers
   * that need them happen to want: a rule that decides what a caller may
   * see has to be able to read the thing it is a rule about, and a
   * service that handed out only what it guessed would be a rule that
   * cannot be extended without guessing again.
   */
  async resolve(user: AuthenticatedUser, idOrSlug: string): Promise<ArticleSelect> {
    const row = await this.articles.findByReference(user, idOrSlug);
    if (!row) throw new NotFoundException('Article not found');
    return row;
  }
}
