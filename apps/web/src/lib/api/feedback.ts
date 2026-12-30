import type { CommentPage, Verification, VerificationOutcome } from '@iqz-kb/shared';
import { del, get, post } from './request';

/**
 * Feedback on an article: verifications, comments, bookmarks, and the
 * click that tells the ranking an article was useful.
 */
export const feedbackApi = {
  verify: (articleId: string, outcome: VerificationOutcome, note = '') =>
    post<Verification>(`/articles/${encodeURIComponent(articleId)}/verifications`, { outcome, note }),

  /**
   * What the readers said about the fix.
   *
   * The reveal flag asks for the notes of a `secret` article, which are
   * withheld otherwise. The ask is recorded in the audit log, so it is
   * only sent when the reader has asked for the content.
   */
  verificationSummary: (articleId: string, reveal = false) =>
    get<Verification>(
      `/articles/${encodeURIComponent(articleId)}/verifications${reveal ? '?reveal=true' : ''}`,
    ),

  /**
   * The thread on an article.
   *
   * The bodies of the comments on a `secret` article are withheld
   * otherwise, and are asked for with the same flag.
   */
  comments: (articleId: string, reveal = false) =>
    get<CommentPage>(
      `/articles/${encodeURIComponent(articleId)}/comments${reveal ? '?reveal=true' : ''}`,
    ),

  addComment: (articleId: string, bodyMd: string) =>
    post<Comment>(`/articles/${encodeURIComponent(articleId)}/comments`, { bodyMd }),

  /**
   * Take a comment off the thread.
   *
   * The API is what decides: the author of the comment may delete it,
   * and so may a curator, and anybody else is refused with a 403.
   */
  deleteComment: (articleId: string, commentId: string) =>
    del<{ ok: boolean }>(
      `/articles/${encodeURIComponent(articleId)}/comments/${encodeURIComponent(commentId)}`,
    ),

  bookmark: (articleId: string) =>
    post<{ ok: boolean }>(`/articles/${encodeURIComponent(articleId)}/bookmark`),

  unbookmark: (articleId: string) =>
    del<{ ok: boolean }>(`/articles/${encodeURIComponent(articleId)}/bookmark`),

  bookmarks: () => get<string[]>('/me/bookmarks'),

  recordClick: (articleId: string) =>
    post<{ ok: boolean }>(`/articles/${encodeURIComponent(articleId)}/click`),
};
