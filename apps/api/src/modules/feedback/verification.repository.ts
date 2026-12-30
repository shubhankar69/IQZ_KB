import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { VerificationOutcome } from '@iqz-kb/shared';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import { displayNames } from '../../db/display-names';
import { createStamp, undeleteStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `verifications` table.
 *
 * One verification per developer per article: the second report replaces
 * the first, rather than sitting next to it as a contradiction.
 */
@Injectable()
export class VerificationRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * Record (or replace) this developer's report on a fix.
   *
   * A developer who has verified a fix before and verifies it again
   * finds the row that is still there, so the report is replaced and the
   * row comes back to life rather than a second row appearing beside it.
   */
  async record(
    user: AuthenticatedUser,
    articleId: string,
    outcome: VerificationOutcome,
    note: string,
  ): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('verifications')
        .values({
          article_id: articleId,
          outcome,
          note,
          ...createStamp(user.id),
        })
        .onConflict((oc) =>
          oc
            .columns(['article_id', 'created_by'])
            .doUpdateSet({
              outcome,
              note,
              created_at: new Date(),
              ...undeleteStamp(user.id),
            }),
        )
        .execute(),
    );
  }

  /**
   * How many verifications a set of articles has, and how many of them
   * said the fix worked.
   *
   * The articles module shows this beside every article: it is the number
   * that separates a proven fix from a plausible one, and it reads it for
   * a whole page at a time, because a query per article meant a query per
   * article.
   */
  async countsForArticles(
    user: AuthenticatedUser,
    articleIds: string[],
  ): Promise<Array<{ article_id: string; outcome: VerificationOutcome }>> {
    if (articleIds.length === 0) return [];

    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('verifications')
        .where('verifications.deleted_at', 'is', null)
        .select(['article_id', 'outcome'])
        .where('article_id', 'in', articleIds)
        .execute(),
    );
  }

  /**
   * Every report on a fix.
   *
   * The note comes with it: it is required with the outcomes that say the
   * fix did not work, and it is the only part of the record that says
   * why.
   */
  async listForArticle(
    user: AuthenticatedUser,
    articleId: string,
  ): Promise<
    Array<{
      id: string;
      outcome: VerificationOutcome;
      created_by: string;
      note: string;
      created_at: Date;
    }>
  > {
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('verifications')
        .where('verifications.deleted_at', 'is', null)
        .select(['id', 'outcome', 'created_by', 'note', 'created_at'])
        .where('article_id', '=', articleId)
        .execute(),
    );
  }

  /**
   * The display names of the developers who verified.
   *
   * Through `app_display_names` rather than a read of `users`, for the
   * same reason the articles read them that way: the `users` policies
   * admit only the reader's own row.
   */
  async findAuthorNames(
    user: AuthenticatedUser,
    authorIds: string[],
  ): Promise<Map<string, string>> {
    return displayNames(this.db, user, authorIds);
  }
}
