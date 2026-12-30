import { Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import type { ArticleShareLinkSelect, Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp } from '../../db/audit-columns';
import { currentShareTokenHash } from '../../common/share-token';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `article_share_links` table.
 *
 * A row is a link that lets whoever holds its token open one article
 * (migration 032). The policies decide who may see and write the rows:
 * the author of the article and the curators. The repository knows about
 * rows; who may share what, and what a link is for, belongs to the
 * service.
 */
@Injectable()
export class ArticleShareLinkRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * A new link for an article.
   *
   * The hash goes in and never comes out: nothing here selects
   * `token_hash`, so a row read by this repository cannot be turned back
   * into a working link.
   */
  async create(
    user: AuthenticatedUser,
    values: { articleId: string; tokenHash: string },
  ): Promise<ArticleShareLinkSelect> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('article_share_links')
        .values({
          article_id: values.articleId,
          token_hash: values.tokenHash,
          ...createStamp(user.id),
        })
        .returningAll()
        .execute(),
    );

    return rows[0]!;
  }

  /**
   * The links of an article that still work, newest first.
   *
   * A revoked link is not in the list. It no longer does anything, and a
   * list of links that no longer work is a list nobody reads. The
   * revocation is on the audit record.
   */
  async listForArticle(
    user: AuthenticatedUser,
    articleId: string,
  ): Promise<ArticleShareLinkSelect[]> {
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('article_share_links')
        .where('article_id', '=', articleId)
        .where('deleted_at', 'is', null)
        .selectAll()
        .orderBy('created_at', 'desc')
        .execute(),
    );
  }

  /**
   * Revoke a link.
   *
   * The row is kept, stamped and hidden, so the link that was handed out
   * is still on the record after it stops working. `false` means there
   * was no live link with that id on that article.
   */
  async revoke(user: AuthenticatedUser, articleId: string, linkId: string): Promise<boolean> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('article_share_links')
        .set(deleteStamp(user.id))
        .where('id', '=', linkId)
        .where('article_id', '=', articleId)
        .where('deleted_at', 'is', null)
        .returning('id')
        .execute(),
    );

    return rows.length > 0;
  }

  /**
   * The id of the link the request's token belongs to, if it carries one.
   *
   * The token is not compared here. `app_current_share_link_id()` reads
   * the hash the request set on the transaction and looks it up, so the
   * token never travels through a query as a parameter. A request
   * without a token asks nothing.
   */
  async idForCurrentToken(user: AuthenticatedUser): Promise<string | null> {
    if (!currentShareTokenHash()) return null;

    const result = await withUser(this.db, user.id, (trx) =>
      sql<{ id: string | null }>`select app_current_share_link_id() as id`.execute(trx),
    );

    return result.rows[0]?.id ?? null;
  }
}
