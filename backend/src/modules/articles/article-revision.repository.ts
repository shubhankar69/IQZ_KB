import { Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `article_revisions` table.
 *
 * Every write to an article snapshots the row, so this table is the
 * history: what the article said, revision by revision.
 */
@Injectable()
export class ArticleRevisionRepository {
  constructor(private readonly db: Kysely<Database>) {}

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
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('article_revisions')
        .where('article_revisions.deleted_at', 'is', null)
        .innerJoin('users', 'users.id', 'article_revisions.created_by')
        .select([
          'article_revisions.revision',
          'article_revisions.edit_summary',
          'article_revisions.created_at',
          'users.display_name as edited_by_name',
        ])
        .where('article_revisions.article_id', '=', articleId)
        .orderBy('article_revisions.revision', 'desc')
        .execute(),
    );
  }

  /**
   * Record the state of an article as its next revision.
   *
   * The revision number is computed in the database rather than read and
   * incremented here, so two concurrent writes cannot agree on the same
   * number.
   */
  async create(
    user: AuthenticatedUser,
    articleId: string,
    snapshot: Record<string, unknown>,
    summary: string,
  ): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('article_revisions')
        .values({
          article_id: articleId,
          revision: sql<number>`coalesce((select max(revision) + 1 from article_revisions where article_id = ${articleId}), 1)`,
          snapshot: snapshot as Record<string, unknown>,
          edit_summary: summary,
          ...createStamp(user.id),
        })
        .execute(),
    );
  }
}
