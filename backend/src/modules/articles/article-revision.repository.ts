import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { withUser } from '../../db/database';
import { articleScope } from '../../db/visibility';
import { displayNamesIn } from '../../db/display-names';
import { createStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `article_revisions` table.
 *
 * Every write to an article snapshots the row, so this table is the
 * history: what the article said, revision by revision.
 *
 * A revision is visible when the article it belongs to is, which is what
 * the policies say and what the query here says as well.
 */
@Injectable()
export class ArticleRevisionRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The revisions of an article, newest first.
   */
  async list(
    user: AuthenticatedUser,
    articleId: string,
  ): Promise<
    Array<{
      revision: number;
      edit_summary: string;
      created_at: Date;
      edited_by_name: string | null;
    }>
  > {
    return withUser(this.db, user.id, async (tx) => {
      const rows = await tx.article_revisions.findMany({
        where: {
          deleted_at: null,
          article_id: articleId,
          articles: { is: await articleScope(tx, user) },
        },
        select: {
          revision: true,
          edit_summary: true,
          created_at: true,
          created_by: true,
        },
        orderBy: { revision: 'desc' },
      });

      /**
       * The names of the editors.
       *
       * Through `app_display_names` rather than a join on `users`: the
       * `users` policies admit only the reader's own row, so a join
       * inside this transaction would return a missing *row* rather than
       * a missing name, and the history would quietly contain only the
       * reader's own edits. An editor whose name is not readable is an
       * editor whose name is blank; a revision that is not readable is a
       * revision that is not there at all, and the history is meant to be
       * whole.
       *
       * The names are read on this transaction rather than on one of
       * their own, so the rows and the names are read under the same
       * snapshot and the request holds one connection rather than two.
       */
      const names = await displayNamesIn(
        tx,
        rows.map((row) => row.created_by),
      );

      return rows.map((row) => ({
        revision: row.revision,
        edit_summary: row.edit_summary,
        created_at: row.created_at,
        edited_by_name: names.get(row.created_by) ?? null,
      }));
    });
  }

  /**
   * Record the state of an article as its next revision.
   *
   * The revision number is read and incremented in the same transaction
   * that writes the row, and the column is unique on the article and the
   * revision, so two concurrent writes cannot both take the same number:
   * the second one is refused by the index rather than quietly taking a
   * number the first one has already used.
   */
  async create(
    user: AuthenticatedUser,
    articleId: string,
    snapshot: Record<string, unknown>,
    summary: string,
  ): Promise<void> {
    await withUser(this.db, user.id, async (tx) => {
      /**
       * The number this revision gets.
       *
       * The highest revision the article has, plus one. The read and the
       * write happen in one transaction, so the number is claimed as it is
       * taken, and the unique index on the article and the revision
       * refuses a second writer that reaches for the same one.
       */
      const highest = await tx.article_revisions.aggregate({
        where: { article_id: articleId },
        _max: { revision: true },
      });

      /**
       * The revision itself.
       *
       * Written as a count rather than as a row: nothing here needs the
       * row it has just written, and a write that reads the row back is a
       * write that has to satisfy the read policy as well.
       */
      await tx.article_revisions.createMany({
        data: [
          {
            article_id: articleId,
            revision: (highest._max.revision ?? 0) + 1,
            snapshot: snapshot as Prisma.InputJsonValue,
            edit_summary: summary,
            ...createStamp(user.id),
          },
        ],
      });
    });
  }
}
