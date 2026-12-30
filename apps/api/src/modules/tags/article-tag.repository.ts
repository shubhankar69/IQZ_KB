import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { TagSource } from '@iqz-kb/shared';
import type { Database, TagSelect } from '../../db/types';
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
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * The tags of many articles, in one query.
   *
   * Fetching them per article opened a query each; a list of twenty
   * articles meant twenty round trips.
   */
  async forArticles(articleIds: string[]): Promise<ArticleTagRow[]> {
    if (articleIds.length === 0) return [];

    return this.db
      .selectFrom('article_tags')
      .where('article_tags.deleted_at', 'is', null)
      .innerJoin('tags', 'tags.id', 'article_tags.tag_id')
      /**
       * A tag is deleted by a stamp, not by removing the row, so the
       * foreign key never fires and the links survive it. Without this
       * predicate a deleted tag stays on every article that carries it,
       * and a curator who removed a mistaken tag sees it still there.
       */
      .where('tags.deleted_at', 'is', null)
      .select([
        'article_tags.article_id',
        'tags.id',
        'tags.slug',
        'tags.display_name',
        'tags.kind',
        'tags.is_canonical',
        'article_tags.source',
      ])
      .where('article_tags.article_id', 'in', articleIds)
      .execute();
  }

  /**
   * The tags of one article.
   */
  async forArticle(articleId: string): Promise<ArticleTagRow[]> {
    return this.db
      .selectFrom('article_tags')
      .where('article_tags.deleted_at', 'is', null)
      .innerJoin('tags', 'tags.id', 'article_tags.tag_id')
      .where('tags.deleted_at', 'is', null)
      .select([
        'tags.id',
        'tags.slug',
        'tags.display_name',
        'tags.kind',
        'tags.is_canonical',
        'article_tags.source',
      ])
      .where('article_tags.article_id', '=', articleId)
      .execute();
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
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('article_tags')
        .where('article_tags.deleted_at', 'is', null)
        .innerJoin('articles', 'articles.id', 'article_tags.article_id')
        .where('articles.deleted_at', 'is', null)
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('tag_id', '=', tagId)
        .execute(),
    );

    return Number(rows[0]?.n ?? 0);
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
    await withUser(this.db, user.id, async (trx) => {
      await trx.deleteFrom('article_tags').where('article_id', '=', articleId).execute();

      if (links.length === 0) return;

      await trx
        .insertInto('article_tags')
        .values(
          links.map((link) => ({
            article_id: articleId,
            tag_id: link.tagId,
            source: link.source,
            ...createStamp(user.id),
          })),
        )
        .onConflict((oc) => oc.columns(['article_id', 'tag_id']).doNothing())
        .execute();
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

    await withUser(this.db, user.id, async (trx) => {
      await trx
        .insertInto('article_tags')
        .columns([
          'article_id',
          'tag_id',
          'source',
          'created_at',
          'created_by',
          'updated_at',
          'updated_by',
        ])
        .expression((eb) =>
          eb
            .selectFrom('article_tags')
            .select([
              'article_id',
              eb.val(canonicalTagId).as('tag_id'),
              'source',
              eb.val(now).as('created_at'),
              eb.val(user.id).as('created_by'),
              eb.val(now).as('updated_at'),
              eb.val(user.id).as('updated_by'),
            ])
            .where('tag_id', '=', aliasTagId),
        )
        .onConflict((oc) => oc.columns(['article_id', 'tag_id']).doNothing())
        .execute();

      await trx.deleteFrom('article_tags').where('tag_id', '=', aliasTagId).execute();
    });
  }
}
