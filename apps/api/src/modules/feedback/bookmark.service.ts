import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticleResolverService } from '../articles/article-resolver.service';
import { BookmarkRepository } from './bookmark.repository';

/**
 * Bookmarks.
 *
 * A developer's private list of articles to come back to. It belongs to
 * one person and to nobody else, which is why it is the one feedback
 * table that is not about the article.
 *
 * The service owns the policy: an article is addressed by its slug, and
 * it is the service that turns that into an id. The repository owns the
 * rows.
 */
@Injectable()
export class BookmarkService {
  constructor(
    private readonly articles: ArticleResolverService,
    private readonly bookmarks: BookmarkRepository,
  ) {}

  async bookmark(user: AuthenticatedUser, idOrSlug: string): Promise<void> {
    const articleId = await this.articles.resolveId(user, idOrSlug);

    await this.bookmarks.add(user, articleId);
  }

  async removeBookmark(user: AuthenticatedUser, idOrSlug: string): Promise<void> {
    const articleId = await this.articles.resolveId(user, idOrSlug);

    await this.bookmarks.remove(user, articleId);
  }

  async listBookmarks(user: AuthenticatedUser): Promise<string[]> {
    return this.bookmarks.listArticleIds(user);
  }
}
