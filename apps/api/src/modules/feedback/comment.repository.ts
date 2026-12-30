import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { CommentSelect, Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp } from '../../db/audit-columns';
import { displayNames } from '../../db/display-names';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `comments` table.
 *
 * The repository returns rows. It does not decide what a comment looks
 * like in the API: that belongs to the service above it. It does resolve
 * the writers' names, because that is a read, and the read is subject to
 * the same Row Level Security as the rest.
 */
@Injectable()
export class CommentRepository {
  constructor(private readonly db: Kysely<Database>) {}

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
    return withUser(this.db, user.id, async (trx) => {
      const rows = await trx
        .selectFrom('comments')
        .where('comments.deleted_at', 'is', null)
        .selectAll()
        .where('comments.article_id', '=', articleId)
        .orderBy('comments.created_at')
        .execute();

      const count = await trx
        .selectFrom('comments')
        .where('comments.deleted_at', 'is', null)
        .where('comments.article_id', '=', articleId)
        .select((eb) => eb.fn.countAll().as('n'))
        .execute();

      return { rows, total: Number(count[0]?.n ?? 0) };
    });
  }

  /**
   * One comment, if the reader may see it.
   *
   * The read policy admits a comment when its article is visible, so a
   * comment on an article the reader cannot open is not found here.
   */
  async findById(user: AuthenticatedUser, id: string): Promise<CommentSelect | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('comments')
        .where('comments.deleted_at', 'is', null)
        .where('comments.id', '=', id)
        .selectAll()
        .execute(),
    );

    return rows[0];
  }

  async create(
    user: AuthenticatedUser,
    articleId: string,
    bodyMd: string,
    parentId: string | null,
  ): Promise<CommentSelect> {
    const created = await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('comments')
        .values({
          article_id: articleId,
          parent_id: parentId,
          body_md: bodyMd,
          ...createStamp(user.id),
        })
        .returningAll()
        .execute(),
    );

    return created[0]!;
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
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('comments')
        .set(deleteStamp(user.id))
        .where('id', '=', id)
        .execute(),
    );
  }
}
