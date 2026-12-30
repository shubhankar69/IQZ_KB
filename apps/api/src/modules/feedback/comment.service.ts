import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  canDeleteComment,
  masksBody,
  COMMENT_THREAD_MAX,
  type Comment,
  type CommentPage,
} from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { RefusalException } from '../../common/refusal';
import { redactSecretMatches } from '../../common/secret-scanner';
import { AuditService } from '../../db/audit.service';
import { ArticleResolverService } from '../articles/article-resolver.service';
import { CommentRepository } from './comment.repository';

/**
 * The discussion on an article.
 *
 * Comments are notes from other developers: did the fix apply cleanly,
 * did you hit a variation. They are threaded, so a comment can answer
 * another comment.
 *
 * The service owns the policy and the mapping; the repository owns the
 * rows.
 */
@Injectable()
export class CommentService {
  constructor(
    private readonly articles: ArticleResolverService,
    private readonly comments: CommentRepository,
    private readonly audit: AuditService,
  ) {}

  /**
   * A page of the thread on an article.
   *
   * A `secret` article withholds its body, and the thread withholds its
   * words for the same reason: a comment that carries the credential the
   * article was classified as secret for would hand it over through the
   * discussion, which is the one place a reader is guaranteed to look.
   *
   * The reveal is the article's own mechanism, the same query parameter
   * and the same audit entry: a reader who has said that they want to
   * see the content of a secret article gets the thread as well, and the
   * reveal is on the record.
   */
  async listComments(
    user: AuthenticatedUser,
    idOrSlug: string,
    reveal = false,
    limit?: number,
    offset?: number,
  ): Promise<CommentPage> {
    const article = await this.articles.resolve(user, idOrSlug);

    const masks = masksBody(article.classification);

    if (masks && reveal) {
      await this.audit.recordSafely(user.id, 'article.reveal', 'article', article.id, {
        classification: article.classification,
        target: 'comments',
      });
    }

    const withheld = masks && !reveal;

    const { rows: allRows, total } = await this.comments.listForArticle(user, article.id);

    /**
     * The page.
     *
     * The page is taken from the end of the thread, because the newest
     * comments are the ones a reader came for and the oldest are the
     * ones that are dropped when the thread is longer than the page.
     * The comments on the page are still ordered oldest first, so a reply
     * follows the comment it answers.
     *
     * The offset walks backwards from the newest comment, so the default
     * page is the one a reader wants and the earlier pages are the ones
     * they ask for when the thread turns out to be longer than they
     * thought.
     */
    const pageSize =
      limit === undefined || !Number.isFinite(limit) || limit <= 0
        ? COMMENT_THREAD_MAX
        : Math.min(Math.floor(limit), COMMENT_THREAD_MAX);

    const end = Math.max(0, total - Math.max(offset ?? 0, 0));
    const start = Math.max(0, end - pageSize);
    const rows = allRows.slice(start, end);

    /**
     * The writers' names come from `app_display_names` rather than a join
     * on `users`. The `users` policies admit only the reader's own row, so
     * a join would drop every comment written by anybody else: the thread
     * would appear to contain only the reader's own notes.
     */
    const names = await this.comments.authorNames(
      user,
      [...new Set(rows.map((row) => row.created_by))],
    );

    /**
     * The replies whose parent is gone.
     *
     * Deleting a comment does not delete the answers to it, so a reply
     * can outlive the comment it answers. Such a reply is shown, and it
     * is shown as a comment in its own right: the parent is not in the
     * thread any more, so pointing at it would be pointing at something
     * the reader cannot see and cannot make sense of. The row keeps the
     * parent it was written against, and the reader is shown a thread
     * that has no dangling end.
     */
    const present = new Set(rows.map((row) => row.id));

    const comments = rows.map((row) => {
      const comment: Comment = {
        id: row.id,
        articleId: row.article_id,
        userId: row.created_by,
        authorName: names.get(row.created_by) ?? 'Unknown',
        bodyMd: withheld ? '' : row.body_md,
        parentId: row.parent_id && present.has(row.parent_id) ? row.parent_id : null,
        createdAt: row.created_at.toISOString(),
      };

      if (withheld) {
        comment.contentRestricted = true;
      }

      return comment;
    });

    return {
      comments,
      total,
      hasEarlier: start > 0,
      hasLater: end < total,
    };
  }

  async addComment(
    user: AuthenticatedUser,
    idOrSlug: string,
    bodyMd: string,
    parentId?: string,
  ): Promise<Comment> {
    const articleId = await this.articles.resolveId(user, idOrSlug);

    /**
     * A reply answers a comment on the same article.
     *
     * The thread belongs to an article: a reply that points at a comment
     * somewhere else hangs off the article it was written on and answers
     * a conversation the reader cannot see there, so the thread is broken
     * in both directions. The parent is looked up rather than trusted,
     * and the article it belongs to is compared with this one.
     */
    if (parentId) {
      const parent = await this.comments.findById(user, parentId);

      if (!parent) {
        throw new NotFoundException('The comment being answered was not found.');
      }

      if (parent.article_id !== articleId) {
        throw new BadRequestException(
          'A reply has to answer a comment on the same article.',
        );
      }
    }

    /**
     * A credential is removed from the comment before it is written down.
     *
     * The scanner's rules are conservative on purpose: a `password=` in a
     * comment is usually a placeholder, and refusing the comment would
     * break a real conversation about a broken connection string. An
     * article has somewhere to put content that holds a credential: it
     * is escalated to `secret`. A comment has nowhere to put it, so the
     * credential goes instead, and what is stored is the comment with
     * the secret taken out of it.
     *
     * The redaction is recorded, because a comment that came back
     * different from the one that was written is something the reader
     * of the thread is entitled to know about.
     */
    const redacted = redactSecretMatches(bodyMd);

    const row = await this.comments.create(user, articleId, redacted.text, parentId ?? null);

    if (redacted.removed > 0) {
      await this.audit.recordSafely(user.id, 'comment.redact', 'article', articleId, {
        commentId: row.id,
        removed: redacted.removed,
      });
    }

    return {
      id: row.id,
      articleId: row.article_id,
      userId: row.created_by,
      authorName: user.displayName,
      /**
       * What was actually stored, rather than what was typed: the
       * author sees the comment as it is on the thread, secret removed.
       */
      bodyMd: row.body_md,
      parentId: row.parent_id,
      createdAt: row.created_at.toISOString(),
    };
  }

  /**
   * Take a comment off the thread.
   *
   * The comment's author may do it, and a curator may do it. Nobody
   * else may: the thread is a conversation between the people who wrote
   * it, and a reader who disagrees with a comment cannot answer it and
   * delete it in the same breath.
   *
   * The comment is stamped rather than removed, so the deletion is on
   * the record and the replies to it survive.
   */
  async deleteComment(
    user: AuthenticatedUser,
    idOrSlug: string,
    commentId: string,
  ): Promise<void> {
    const articleId = await this.articles.resolveId(user, idOrSlug);

    const comment = await this.comments.findById(user, commentId);

    if (!comment || comment.article_id !== articleId) {
      throw new NotFoundException('The comment was not found.');
    }

    if (!canDeleteComment(user.role, user.id, comment.created_by)) {
      throw new RefusalException(
        'not_the_comment_author_or_curator',
        'Only the author of the comment or a curator can delete it.',
      );
    }

    await this.comments.softDelete(user, comment.id);

    await this.audit.recordSafely(user.id, 'comment.delete', 'article', articleId, {
      commentId: comment.id,
      commentAuthorId: comment.created_by,
    });
  }
}
