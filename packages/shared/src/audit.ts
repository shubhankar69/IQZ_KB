/**
 * The audit vocabulary.
 *
 * The audit log records who did what to which kind of thing. Both ends
 * need to agree on that vocabulary: the API writes it, and the admin
 * console filters by it. Naming the entity types once means a new one
 * cannot be written by the API and be missing from the console's filter.
 */

/**
 * The kinds of thing the audit log can point at.
 *
 * `session` is not a thing in the database. It is the session itself: the
 * sign-in, the sign-out, and the refusals that happened around them. The
 * security events point at a session rather than at a user because a
 * refusal often has no user to point at, and a sign-in is about the
 * session that was opened rather than about the record it belongs to.
 */
export const AUDIT_ENTITY_TYPES = [
  'article',
  'client',
  'project',
  'tag',
  'user',
  'attachment',
  'session',
] as const;

export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

/** The actions the system records. */
export const AUDIT_ACTIONS = [
  'article.create',
  'article.update',
  'article.publish',
  'article.mark_outdated',
  'article.mark_current',
  'article.archive',
  'article.restore',
  'article.delete',
  'article.reveal',
  /**
   * The share links of a secret article.
   *
   * A link lets somebody who could not otherwise read the article open
   * it, so the hand that made one and the hand that took one back are
   * both things the log has to be able to answer for. They point at the
   * article; the link's id travels in the detail payload.
   */
  'article.share_link_created',
  'article.share_link_revoked',
  'article.escalate',
  'client.create',
  'client.update',
  'client.delete',
  'project.create',
  'project.update',
  'project.delete',
  'tag.create',
  'tag.update',
  'tag.merge',
  'tag.ignore_similarity',
  'tag.unignore_similarity',
  'tag.promote',
  'tag.delete',
  'user.update',
  'access.grant',
  'access.revoke',
  'attachment.reveal',
  'attachment.delete',
  /**
   * The discussion and the verdicts.
   *
   * These are events about the words that hang off an article rather
   * than about the article itself. A comment that was taken down, and a
   * comment or a verdict whose text had a credential removed from it
   * before it was written down, are things somebody did that the log
   * has to be able to answer for.
   *
   * They point at the article they belong to: the comment and the
   * verdict have no label of their own for the console to show, and the
   * id of the row they are about travels in the detail payload.
   */
  'comment.delete',
  'comment.redact',
  'verification.redact',
  /**
   * The security events.
   *
   * These are the events the OWASP logging guidance asks for and that the
   * log did not carry at all: who signed in, who was refused, and who
   * read the record. They are written to the same append-only table as
   * the business events, because the table is already the one thing in
   * the system that cannot be edited afterwards.
   */
  'auth.login',
  'auth.logout',
  'auth.denied',
  'audit.read',
  /**
   * The read of the search history.
   *
   * The unmet-demand dashboard shows the search text of everybody who
   * has used the system to an administrator, because the policy admits
   * an administrator to every row. A read of other people's searches is
   * something somebody did, and the record of what somebody did is the
   * point of this table.
   */
  'search.read',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];
