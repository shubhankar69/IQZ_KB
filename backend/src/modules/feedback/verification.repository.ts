import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { VerificationOutcome } from '../../shared';
import { withUser } from '../../db/database';
import { articleScope } from '../../db/visibility';
import { displayNames } from '../../db/display-names';
import { createStamp, undeleteStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `verifications` table.
 *
 * One verification per developer per article: the second report replaces
 * the first, rather than sitting next to it as a contradiction.
 *
 * A verification is visible when the article it is about is, which is
 * what the policies say and what the queries here say as well.
 */
@Injectable()
export class VerificationRepository {
  constructor(private readonly db: PrismaClient) {}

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
    await withUser(this.db, user.id, (tx) =>
      /**
       * One statement, as before.
       *
       * The unique constraint is on `(article_id, created_by)`, so the
       * conflict is on the developer's own report of this article: the
       * row is written again and the update half of the upsert replaces
       * what was there. A find followed by a write would leave a window
       * in which two reports of the same article both found nothing and
       * one of them lost.
       */
      tx.verifications.upsert({
        where: {
          article_id_created_by: {
            article_id: articleId,
            created_by: user.id,
          },
        },
        create: {
          article_id: articleId,
          outcome,
          note,
          ...createStamp(user.id),
        },
        update: {
          outcome,
          note,
          created_at: new Date(),
          ...undeleteStamp(user.id),
        },
      }),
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

    return withUser(this.db, user.id, async (tx) =>
      tx.verifications.findMany({
        where: {
          deleted_at: null,
          article_id: { in: articleIds },
          articles: { is: await articleScope(tx, user) },
        },
        select: { article_id: true, outcome: true },
      }),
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
    return withUser(this.db, user.id, async (tx) =>
      tx.verifications.findMany({
        where: {
          deleted_at: null,
          article_id: articleId,
          articles: { is: await articleScope(tx, user) },
        },
        select: {
          id: true,
          outcome: true,
          created_by: true,
          note: true,
          created_at: true,
        },
      }),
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
