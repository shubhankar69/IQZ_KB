import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `article_code_blocks` table.
 *
 * The blocks of an article are replaced wholesale on every save, so this
 * table is written in one statement and read in one.
 */
@Injectable()
export class ArticleCodeBlockRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * The blocks of an article, in order.
   */
  async list(
    user: AuthenticatedUser,
    articleId: string,
  ): Promise<
    Array<{ id: string; position: number; language: string; content: string }>
  > {
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('article_code_blocks')
        .where('article_code_blocks.deleted_at', 'is', null)
        .select(['id', 'position', 'language', 'content'])
        .where('article_id', '=', articleId)
        .orderBy('position')
        .execute(),
    );
  }

  /**
   * Replace an article's blocks with the given ones.
   *
   * The delete and the insert happen in one transaction, so an article
   * never has a half-applied set of blocks. A reader would otherwise see
   * the old block two and the new block three, out of order.
   */
  async replace(
    user: AuthenticatedUser,
    articleId: string,
    blocks: Array<{
      position: number;
      language: string;
      content: string;
      contentHash: string;
    }>,
  ): Promise<void> {
    await withUser(this.db, user.id, async (trx) => {
      await trx.deleteFrom('article_code_blocks').where('article_id', '=', articleId).execute();

      if (blocks.length === 0) return;

      await trx
        .insertInto('article_code_blocks')
        .values(
          blocks.map((block) => ({
            article_id: articleId,
            position: block.position,
            language: block.language,
            content: block.content,
            content_hash: block.contentHash,
            ...createStamp(user.id),
          })),
        )
        .execute();
    });
  }
}
