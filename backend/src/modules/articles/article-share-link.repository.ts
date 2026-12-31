import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { ArticleShareLinkSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { articleScope } from '../../db/visibility';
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
 *
 * The links of an article are visible when the article is, so the query
 * carries the read rules of the reader as well.
 */
@Injectable()
export class ArticleShareLinkRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * A new link for an article.
   *
   * The hash goes in and does not come out as a link: the row carries the
   * SHA-256 of the token, and a hash cannot be turned back into the token
   * that made it, so a row read by this repository cannot be turned back
   * into a working link.
   */
  async create(
    user: AuthenticatedUser,
    values: { articleId: string; tokenHash: string },
  ): Promise<ArticleShareLinkSelect> {
    return withUser(this.db, user.id, (tx) =>
      tx.article_share_links.create({
        data: {
          article_id: values.articleId,
          token_hash: values.tokenHash,
          ...createStamp(user.id),
        },
      }),
    );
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
    return withUser(this.db, user.id, async (tx) =>
      tx.article_share_links.findMany({
        where: {
          article_id: articleId,
          deleted_at: null,
          articles: { is: await articleScope(tx, user) },
        },
        orderBy: { created_at: 'desc' },
      }),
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
    const result = await withUser(this.db, user.id, (tx) =>
      tx.article_share_links.updateMany({
        where: { id: linkId, article_id: articleId, deleted_at: null },
        data: deleteStamp(user.id),
      }),
    );

    return result.count > 0;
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

    const rows = await withUser(this.db, user.id, (tx) =>
      tx.$queryRaw<{ id: string | null }[]>`select app_current_share_link_id() as id`,
    );

    return rows[0]?.id ?? null;
  }
}
