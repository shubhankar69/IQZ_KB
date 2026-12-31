import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { withUser } from '../../db/database';
import { articleScope } from '../../db/visibility';
import { createStamp, deleteStamp, undeleteStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `bookmarks` table.
 *
 * Every query goes through `withUser`, so the identity of the caller is
 * set on the connection, and a bookmark cannot be read or written on
 * somebody else's behalf.
 *
 * A bookmark is only useful for an article its owner may open, so the
 * list carries the read rules of the reader: a bookmark of an article
 * that has gone out of reach is not in the list, because opening it would
 * only produce a 404.
 *
 * The repository knows about rows. It does not know that a bookmark is
 * addressed by an article's slug rather than its id: that is the service's
 * business, and it is the service that resolves it.
 */
@Injectable()
export class BookmarkRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * Remember an article.
   *
   * Bookmarking the same article twice is not an error: it is the same
   * bookmark. The row that is already there, including one that was
   * removed before, is brought back rather than a second one being
   * written beside it.
   */
  async add(user: AuthenticatedUser, articleId: string): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      /**
       * One statement, as before.
       *
       * The primary key is `(created_by, article_id)`, so the conflict is
       * on the row itself: writing it again is the row being brought
       * back, and the update half of the upsert is what brings it back.
       * A find followed by a write would leave a window in which two
       * bookmarks of the same article both found nothing and one of them
       * lost.
       */
      tx.bookmarks.upsert({
        where: {
          created_by_article_id: {
            created_by: user.id,
            article_id: articleId,
          },
        },
        create: {
          article_id: articleId,
          ...createStamp(user.id),
        },
        update: undeleteStamp(user.id),
      }),
    );
  }

  /**
   * Forget an article.
   *
   * The row is kept, stamped, and hidden, so that removing a bookmark
   * is on the record rather than only the absence of one.
   */
  async remove(user: AuthenticatedUser, articleId: string): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      /**
       * Many, not one, so that removing a bookmark that is not there is
       * still the absence of one rather than an error.
       */
      tx.bookmarks.updateMany({
        where: { created_by: user.id, article_id: articleId },
        data: deleteStamp(user.id),
      }),
    );
  }

  /**
   * The articles this user has bookmarked.
   */
  async listArticleIds(user: AuthenticatedUser): Promise<string[]> {
    const rows = await withUser(this.db, user.id, async (tx) =>
      tx.bookmarks.findMany({
        where: {
          deleted_at: null,
          created_by: user.id,
          articles: { is: await articleScope(tx, user) },
        },
        select: { article_id: true },
      }),
    );

    return rows.map((row) => row.article_id);
  }
}
