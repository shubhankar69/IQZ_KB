import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { CommentSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { articleScope } from '../../db/visibility';
import { createStamp, deleteStamp } from '../../db/audit-columns';
import { displayNames } from '../../db/display-names';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `comments` table.
 *
 * The repository returns rows. It does not decide what a comment looks
 * like in the API: that belongs to the service above it. It does resolve
 * the writers' names, because that is a read, and the read is subject to
 * the same rules as the rest.
 *
 * A comment is visible when the article it hangs off is. That is what the
 * policies say, and it is what the queries here say as well: a comment on
 * an article the reader may not open is not found.
 */
@Injectable()
export class CommentRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The display names of the given users, keyed by user id.
   *
   * The `users` table admits only the reader's own row, so the names come
   * through the `app_display_names` helper rather than a join. See
   * `db/display-names.ts` for why.
   */
  async authorNames(
    user: AuthenticatedUser,
    userIds: string[],
  ): Promise<Map<string, string>> {
    return displayNames(this.db, user, userIds);
  }

  /**
   * The thread on an article, oldest first.
   *
   * The whole thread, and the count of it.
   *
   * The count is what the page is built from, so it is asked for here
   * rather than counted again above. The two are read together, in one
   * transaction, so a comment written between them cannot make the count
   * and the page disagree.
   */
  async listForArticle(
    user: AuthenticatedUser,
    articleId: string,
  ): Promise<{ rows: CommentSelect[]; total: number }> {
    return withUser(this.db, user.id, async (tx) => {
      const articles = { is: await articleScope(tx, user) };

      const rows = await tx.comments.findMany({
        where: { deleted_at: null, article_id: articleId, articles },
        orderBy: { created_at: 'asc' },
      });

      const total = await tx.comments.count({
        where: { deleted_at: null, article_id: articleId, articles },
      });

      return { rows, total };
    });
  }

  /**
   * One comment, if the reader may see it.
   *
   * The read rules admit a comment when its article is visible, so a
   * comment on an article the reader cannot open is not found here.
   */
  async findById(user: AuthenticatedUser, id: string): Promise<CommentSelect | undefined> {
    const row = await withUser(this.db, user.id, async (tx) =>
      tx.comments.findFirst({
        where: { deleted_at: null, id, articles: { is: await articleScope(tx, user) } },
      }),
    );

    return row ?? undefined;
  }

  async create(
    user: AuthenticatedUser,
    articleId: string,
    bodyMd: string,
    parentId: string | null,
  ): Promise<CommentSelect> {
    return withUser(this.db, user.id, (tx) =>
      tx.comments.create({
        data: {
          article_id: articleId,
          parent_id: parentId,
          body_md: bodyMd,
          ...createStamp(user.id),
        },
      }),
    );
  }

  /**
   * Take a comment off the thread.
   *
   * The row is kept and stamped rather than removed. The thread is read
   * by everybody, for as long as the article exists, so a comment that
   * should not be there has to be able to go: and the removal has to be
   * on the record rather than only the absence of the row, which is what
   * the stamp is for.
   *
   * The replies are left alone. A reply is somebody's answer to a
   * comment, and the answer is theirs whatever the comment said; deleting
   * the question does not make the answer wrong.
   */
  async softDelete(user: AuthenticatedUser, id: string): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      /**
       * Many, not one, so that taking off a comment that is not there is
       * still the absence of one rather than an error.
       */
      tx.comments.updateMany({
        where: { id },
        data: deleteStamp(user.id),
      }),
    );
  }
}
