import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { withUser } from '../../db/database';
import { articleScope } from '../../db/visibility';
import { createStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `article_code_blocks` table.
 *
 * The blocks of an article are replaced wholesale on every save, so this
 * table is written in one statement and read in one.
 *
 * A block is visible when the article it belongs to is, which is what the
 * policies say and what the query here says as well.
 */
@Injectable()
export class ArticleCodeBlockRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The blocks of an article, in order.
   */
  async list(
    user: AuthenticatedUser,
    articleId: string,
  ): Promise<
    Array<{ id: string; position: number; language: string; content: string }>
  > {
    return withUser(this.db, user.id, async (tx) =>
      tx.article_code_blocks.findMany({
        where: {
          deleted_at: null,
          article_id: articleId,
          articles: { is: await articleScope(tx, user) },
        },
        select: { id: true, position: true, language: true, content: true },
        orderBy: { position: 'asc' },
      }),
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
    await withUser(this.db, user.id, async (tx) => {
      await tx.article_code_blocks.deleteMany({ where: { article_id: articleId } });

      if (blocks.length === 0) return;

      /**
       * The new blocks, in one statement.
       *
       * The table is unique on the article and the position, and the
       * delete above has already made those positions free, so the whole
       * set goes in as one insert rather than a row at a time.
       */
      await tx.article_code_blocks.createMany({
        data: blocks.map((block) => ({
          article_id: articleId,
          position: block.position,
          language: block.language,
          content: block.content,
          content_hash: block.contentHash,
          ...createStamp(user.id),
        })),
      });
    });
  }
}
