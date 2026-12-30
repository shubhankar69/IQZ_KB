import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp, undeleteStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `bookmarks` table.
 *
 * Every query goes through `withUser`, so Row Level Security applies and
 * a bookmark cannot be read or written on somebody else's behalf.
 *
 * The repository knows about rows. It does not know that a bookmark is
 * addressed by an article's slug rather than its id: that is the service's
 * business, and it is the service that resolves it.
 */
@Injectable()
export class BookmarkRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * Remember an article.
   *
   * Bookmarking the same article twice is not an error: it is the same
   * bookmark. The row that is already there, including one that was
   * removed before, is brought back rather than a second one being
   * written beside it.
   */
  async add(user: AuthenticatedUser, articleId: string): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('bookmarks')
        .values({
          article_id: articleId,
          ...createStamp(user.id),
        })
        .onConflict((oc) =>
          oc.columns(['created_by', 'article_id']).doUpdateSet(undeleteStamp(user.id)),
        )
        .execute(),
    );
  }

  /**
   * Forget an article.
   *
   * The row is kept, stamped, and hidden, so that removing a bookmark
   * is on the record rather than only the absence of one.
   */
  async remove(user: AuthenticatedUser, articleId: string): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('bookmarks')
        .set(deleteStamp(user.id))
        .where('created_by', '=', user.id)
        .where('article_id', '=', articleId)
        .execute(),
    );
  }

  /**
   * The articles this user has bookmarked.
   */
  async listArticleIds(user: AuthenticatedUser): Promise<string[]> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('bookmarks')
        .where('bookmarks.deleted_at', 'is', null)
        .select('article_id')
        .where('created_by', '=', user.id)
        .execute(),
    );

    return rows.map((row) => row.article_id);
  }
}
