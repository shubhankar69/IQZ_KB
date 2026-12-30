import { Injectable, NotFoundException } from '@nestjs/common';
import type { Tag } from '@iqz-kb/shared';
import { isUuid } from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { toTag } from './tag.mapper';
import { ArticleTagRepository } from './article-tag.repository';
import { TagRepository } from './tag.repository';

/**
 * Reading the taxonomy.
 *
 * Tags are read from three places (the full list for the admin console, one
 * article's tags for the article page, and many articles' tags for a list of
 * results) and they are read a lot.
 */
@Injectable()
export class TagsService {
  constructor(
    private readonly tags: TagRepository,
    private readonly articleTags: ArticleTagRepository,
  ) {}

  async list(): Promise<Tag[]> {
    const rows = await this.tags.list();

    return rows.map((row) => ({ ...toTag(row), usageCount: Number(row.usage ?? 0) }));
  }

  /**
   * The tags for many articles in one query.
   *
   * Fetching them per article opened a query each; a list of twenty
   * articles meant twenty round trips.
   */
  async forArticles(articleIds: string[]): Promise<Map<string, Tag[]>> {
    const byArticle = new Map<string, Tag[]>();
    if (articleIds.length === 0) return byArticle;

    const rows = await this.articleTags.forArticles(articleIds);

    for (const row of rows) {
      if (!row.article_id) continue;
      const list = byArticle.get(row.article_id) ?? [];
      list.push(toTag(row));
      byArticle.set(row.article_id, list);
    }

    return byArticle;
  }

  /**
   * One tag.
   *
   * The same shape the list returns, so a caller that already understands
   * the list does not have to learn a second one.
   */
  async get(user: AuthenticatedUser, tagId: string): Promise<Tag> {
    // The id comes straight from the URL. A value that is not a uuid is a
    // bad request, not a database error.
    if (!isUuid(tagId)) throw new NotFoundException('Tag not found');

    const tag = await this.tags.findById(user, tagId);
    if (!tag) throw new NotFoundException('Tag not found');

    return toTag(tag);
  }

  /**
   * The ids of the tags with these slugs.
   *
   * The search filters by tag, and it needs the ids before it can ask
   * the database about the articles.
   */
  async idsForSlugs(slugs: string[]): Promise<string[]> {
    return this.tags.idsForSlugs(slugs);
  }

  async forArticle(articleId: string): Promise<Tag[]> {
    const rows = await this.articleTags.forArticle(articleId);

    return rows.map((row) => toTag(row));
  }
}
