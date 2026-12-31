/**
 * The reasons a request can be refused.
 *
 * A refusal the application made carries a code from this vocabulary
 * beside its message. The message is a sentence, so anything that wants
 * to tell two refusals apart has to read English; the reason is the
 * machine-readable half, and it is what a console filters by.
 *
 * The list lives here rather than in either end because both ends need
 * it: the API writes the reason into the body of the refusal, and the
 * web reads it back. Two lists would drift, and a reason the web does
 * not know is a reason the web cannot explain to the reader who was
 * refused.
 */
export const REFUSAL_REASONS = [
  /** The caller does not hold the role the route requires. */
  'role_not_permitted',
  /** There is no signed-in user on the request. */
  'no_principal',
  /** The request did not come from the application. */
  'origin_not_allowed',
  /** The caller is neither the author of the thing nor an editor. */
  'not_the_author_or_editor',
  /** The caller is neither the author of the comment nor a curator. */
  'not_the_comment_author_or_curator',
  /** The caller is the author of the article, and may not judge it. */
  'not_the_article_author',
  /** Only an editor or an administrator may lower the classification of something. */
  'only_an_editor_may_de_escalate',
  /** The content is restricted and no reveal was asked for. */
  'restricted_content_not_revealed',
  /** The caller does not own the file they are trying to change. */
  'not_the_attachment_owner',
] as const;

export type RefusalReason = (typeof REFUSAL_REASONS)[number];
