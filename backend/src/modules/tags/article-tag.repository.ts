import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { TagSource } from '../../shared';
import type { TagSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/** A tag, and how an article is filed under it. */
type ArticleTagRow = Pick<
  TagSelect,
  'id' | 'slug' | 'display_name' | 'kind' | 'is_canonical'
> & {
  article_id?: string;
  source: TagSource;
};

/**
 * Data access for the `article_tags` table, the links between articles and
 * the vocabulary they are filed under.
 *
 * The links are replaced wholesale when an article is saved, so this
 * table is written in one statement and read in one.
 */
@Injectable()
export class ArticleTagRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The tags of many articles, in one query.
   *
   * Fetching them per article opened a query each; a list of twenty
   * articles meant twenty round trips.
   */
  async forArticles(articleIds: string[]): Promise<ArticleTagRow[]> {
    if (articleIds.length === 0) return [];

    const rows = await this.db.article_tags.findMany({
      where: {
        deleted_at: null,
        article_id: { in: articleIds },
        /**
         * A tag is deleted by a stamp, not by removing the row, so the
         * foreign key never fires and the links survive it. Without this
         * predicate a deleted tag stays on every article that carries it,
         * and a curator who removed a mistaken tag sees it still there.
         */
        tags: { deleted_at: null },
      },
      select: {
        article_id: true,
        source: true,
        tags: {
          select: {
            id: true,
            slug: true,
            display_name: true,
            kind: true,
            is_canonical: true,
          },
        },
      },
    });

    return rows.map((row) => ({
      article_id: row.article_id,
      id: row.tags.id,
      slug: row.tags.slug,
      display_name: row.tags.display_name,
      kind: row.tags.kind,
      is_canonical: row.tags.is_canonical,
      source: row.source as TagSource,
    }));
  }

  /**
   * The tags of one article.
   */
  async forArticle(articleId: string): Promise<ArticleTagRow[]> {
    const rows = await this.db.article_tags.findMany({
      where: {
        deleted_at: null,
        article_id: articleId,
        tags: { deleted_at: null },
      },
      select: {
        source: true,
        tags: {
          select: {
            id: true,
            slug: true,
            display_name: true,
            kind: true,
            is_canonical: true,
          },
        },
      },
    });

    return rows.map((row) => ({
      id: row.tags.id,
      slug: row.tags.slug,
      display_name: row.tags.display_name,
      kind: row.tags.kind,
      is_canonical: row.tags.is_canonical,
      source: row.source as TagSource,
    }));
  }

  /**
   * How many articles are filed under a tag.
   *
   * Only the articles that are still there. An article is deleted by a
   * stamp, so the links to it survive, and a count that included them
   * would refuse to delete a tag whose articles had all gone, and would
   * tell the curator that files which are not in the knowledge base are
   * still filed under it.
   */
  async countForTag(user: AuthenticatedUser, tagId: string): Promise<number> {
    return withUser(this.db, user.id, (tx) =>
      tx.article_tags.count({
        where: {
          deleted_at: null,
          tag_id: tagId,
          articles: { deleted_at: null },
        },
      }),
    );
  }

  /**
   * Replace an article's tags with the given ones.
   *
   * The links are replaced wholesale rather than merged: what an article
   * is filed under is what the last save said it is filed under.
   */
  async replaceForArticle(
    user: AuthenticatedUser,
    articleId: string,
    links: Array<{ tagId: string; source: TagSource }>,
  ): Promise<void> {
    await withUser(this.db, user.id, async (tx) => {
      await tx.article_tags.deleteMany({ where: { article_id: articleId } });

      if (links.length === 0) return;

      /**
       * The links are written in one statement, and a link that is already
       * there is left alone: the pair is the primary key, and the same
       * article cannot carry the same tag twice.
       */
      await tx.article_tags.createMany({
        data: links.map((link) => ({
          article_id: articleId,
          tag_id: link.tagId,
          source: link.source,
          ...createStamp(user.id),
        })),
        skipDuplicates: true,
      });
    });
  }

  /**
   * Move every article from one tag to another.
   *
   * One statement rather than a loop: moving the articles is the whole
   * point of a merge, and a loop would issue a statement per article.
   */
  async moveToCanonical(
    user: AuthenticatedUser,
    aliasTagId: string,
    canonicalTagId: string,
  ): Promise<void> {
    const now = new Date();

    await withUser(this.db, user.id, async (tx) => {
      /**
       * The move is an insert that reads the links it is moving, so it
       * cannot be written as a typed query.
       */
      await tx.$executeRaw`
        INSERT INTO article_tags (article_id, tag_id, source, created_at, created_by, updated_at, updated_by)
        SELECT article_id,
               ${canonicalTagId}::uuid,
               source,
               ${now}::timestamptz,
               ${user.id}::uuid,
               ${now}::timestamptz,
               ${user.id}::uuid
          FROM article_tags
         WHERE tag_id = ${aliasTagId}::uuid
        ON CONFLICT (article_id, tag_id) DO NOTHING
      `;

      await tx.article_tags.deleteMany({ where: { tag_id: aliasTagId } });
    });
  }
}
