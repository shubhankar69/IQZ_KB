import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `article_views` table.
 *
 * The table records that a reader opened an article. It is not a change
 * to the article (reading it does not alter it), so nothing here writes
 * to `articles`: the counter on the article row is moved by a trigger in
 * the database, because a reader who may read an article is not
 * necessarily allowed to write to one.
 *
 * The repository knows about rows. Whether an article may be counted is
 * the policy above it, and it is enforced by the insert policy as well:
 * a view can only be recorded for an article the reader can open.
 */
@Injectable()
export class ArticleViewRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * Record that a reader opened an article.
   *
   * At most one view per reader per article per hour: the row is unique
   * on the article, the reader and the hour, so the second open inside
   * the hour is refused by the index. There is no rule to remember and
   * nothing to clean up.
   *
   * Returns whether the view counted. The first open in the hour does;
   * the ones after it do not, and the counter stays where it was.
   */
  async record(user: AuthenticatedUser, articleId: string): Promise<boolean> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('article_views')
        .values({
          article_id: articleId,
          user_id: user.id,
          ...createStamp(user.id),
        })
        .onConflict((oc) =>
          oc.columns(['article_id', 'user_id', 'viewed_hour']).doNothing(),
        )
        .returning('id')
        .execute(),
    );

    return rows.length > 0;
  }
}
