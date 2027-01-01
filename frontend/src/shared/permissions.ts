/**
 * Roles, permissions, and scope helpers.
 *
 * Roles originate in Keycloak and arrive in the OIDC token. The API maps them
 * to these application permissions; no role logic lives in the frontend.
 */

export const ROLES = ['admin', 'editor', 'developer', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/** Ordering is meaningful: higher index implies a superset of the lower. */
const ROLE_RANK: Record<Role, number> = {
  viewer: 0,
  developer: 1,
  editor: 2,
  admin: 3,
};

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function roleAtLeast(role: Role, minimum: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

/**
 * What a role is allowed to do.
 *
 * These are the capabilities, named rather than spelled out at each call
 * site. The API is what enforces them (a role in a token is re-asserted
 * on every request), so these helpers exist for the UI, to decide what to
 * offer rather than what to allow.
 *
 * Keeping them here rather than in the frontend means the answer to "can
 * an editor curate the taxonomy?" is written down once, next to the role
 * ranking it derives from.
 */
const CAPABILITIES = {
  /** Publish, curate the taxonomy, flag articles outdated. */
  curate: 'editor',
  /** Create and publish articles, comment, verify fixes, attach files. */
  contribute: 'developer',
} as const;

export function canCurate(role: Role | undefined): boolean {
  return role !== undefined && roleAtLeast(role, CAPABILITIES.curate);
}

export function canContribute(role: Role | undefined): boolean {
  return role !== undefined && roleAtLeast(role, CAPABILITIES.contribute);
}

/**
 * Whether a user may revise a given article.
 *
 * The rule is narrow on purpose: an author may revise their own, and a
 * curator may revise anyone's. It is the same rule on both sides of the
 * wire, so the button in the UI and the check in the API cannot disagree.
 */
export function canEditArticle(
  role: Role | undefined,
  userId: string | undefined,
  authorId: string,
): boolean {
  if (!userId) return false;
  if (userId === authorId) return true;
  return canCurate(role);
}

/**
 * Whether a user may delete a given article.
 *
 * The rule is the same as the rule for editing: the author of the
 * article, or a curator. The comment used to say that deleting was
 * narrower than editing, which it is not, and a reader would have
 * believed there was a rule here that the code does not implement.
 */
export function canDeleteArticle(
  role: Role | undefined,
  userId: string | undefined,
  authorId: string,
): boolean {
  return canEditArticle(role, userId, authorId);
}

/**
 * Whether a user may verify somebody else's fix.
 *
 * Two rules, and both of them matter.
 *
 * The caller has to be able to contribute at all: a verification is a
 * claim about a fix somebody else wrote, and a reader has nothing to
 * contribute to it.
 *
 * And the caller must not be the author of the article. An author who
 * says their own fix worked is not evidence of anything, and the
 * verification rate carries a quarter of the ranking weight, so a
 * self-verification is a way of promoting one's own article rather than
 * a way of reporting on it.
 *
 * The rule is here rather than in the API and the page separately,
 * because the buttons on the page and the check in the API have to
 * agree: an API that refuses a verdict the page offered is a page that
 * lies.
 */
export function canVerifyFix(
  role: Role | undefined,
  userId: string | undefined,
  authorId: string | undefined,
): boolean {
  if (!userId || !authorId) return false;
  if (!canContribute(role)) return false;
  return userId !== authorId;
}

/**
 * Whether a user may delete a given comment.
 *
 * The comment's own author may take it down, and a curator may take down
 * anybody's. The author is the half that matters most: a note that was
 * wrong, or that carried something it should not have, is the writer's
 * to remove, and nobody else has standing to say so.
 *
 * A curator's half is the same rule the article deletion follows, and for
 * the same reason: the thread is read by everybody, for as long as the
 * article exists, so somebody has to be able to clear it.
 *
 * The role floor is the contributor one, because deleting is a write:
 * a viewer has no writes anywhere in the system.
 */
export function canDeleteComment(
  role: Role | undefined,
  userId: string | undefined,
  authorId: string,
): boolean {
  if (!userId) return false;
  if (!canContribute(role)) return false;
  if (userId === authorId) return true;
  return canCurate(role);
}

/**
 * Data classification: how sensitive an article is.
 *
 * This is a *handling* label, not an audience. Every signed-in IQZ
 * developer can read every published article. What the classification
 * changes is how the content is surfaced:
 *
 *   general_knowledge: ordinary knowledge
 *   client_internal: mentions client specifics; treated ordinarily
 *   client_confidential: the excerpt is redacted wherever the article is
 *                        listed, so it cannot leak into a result list
 *   secret: the body is withheld until it is revealed, and the article
 *           is discoverable only by a curator or by its own author
 *
 * Revealing a masked article is recorded in the audit log, so the
 * classification still protects against accidental exposure even though it
 * does not restrict who can read.
 */
export const DATA_CLASSIFICATIONS = [
  'general_knowledge',
  'client_internal',
  'client_confidential',
  'secret',
] as const;
export type DataClassification = (typeof DATA_CLASSIFICATIONS)[number];

/**
 * The classifications a filter may name.
 *
 * These three describe how an article is handled. `secret` is not one of
 * them for everybody: a secret article is not discoverable by a search,
 * so a filter that named it would be asking for the secret articles of
 * the whole knowledge base, which is a list most readers are not
 * supposed to be able to ask for.
 */
export const FILTERABLE_CLASSIFICATIONS = [
  'general_knowledge',
  'client_internal',
  'client_confidential',
] as const;

/**
 * The classifications a curator may name.
 *
 * A curator holds the whole knowledge base, the secret articles in it
 * included: a secret article a curator cannot find is one nobody has
 * looked at. So a curator may ask for them, and everybody else may not.
 */
export const CURATOR_FILTERABLE_CLASSIFICATIONS = [
  ...FILTERABLE_CLASSIFICATIONS,
  'secret',
] as const;

/**
 * A classification that some reader may filter by.
 */
export type FilterableClassification = (typeof CURATOR_FILTERABLE_CLASSIFICATIONS)[number];

/**
 * The classifications a filter may name, for a reader in this role.
 *
 * The rule is the discovery rule (`canDiscoverSecret` in the articles
 * module) with a role standing in for it. A curator may name `secret`,
 * because a curator may discover every secret article. A developer may
 * not, because a developer may only discover the secret articles they
 * wrote, and a filter is not a way to narrow to your own articles: it is
 * a way to ask the knowledge base a question about itself.
 */
export function filterableClassifications(
  role: Role | undefined,
): readonly DataClassification[] {
  return canCurate(role) ? CURATOR_FILTERABLE_CLASSIFICATIONS : FILTERABLE_CLASSIFICATIONS;
}

/**
 * Whether a user may *lower* an article's classification.
 *
 * Raising one is free to anybody who can write: an author who thinks
 * their article is more sensitive than it was labelled is right about it.
 * Lowering one is a curator's decision, because the article may have been
 * marked secret for a reason somebody else knows, and the person revising
 * it is not the person who knows.
 *
 * The curators are the editors and the administrators, and they are named
 * here rather than reached through the role ranking, because the rule is
 * about two roles and the message the API refuses with has to name them.
 * The article's own author is not one of them: being the author is not
 * standing to lower a classification.
 *
 * The API enforces the same rule, so this copy is what the editor uses to
 * decide what to offer: an option the API would refuse is not offered.
 */
export function canDeEscalateClassification(role: Role | undefined): boolean {
  return role === 'editor' || role === 'admin';
}

export const ARTICLE_STATUSES = ['draft', 'published', 'outdated', 'archived'] as const;
export type ArticleStatus = (typeof ARTICLE_STATUSES)[number];

export const VERIFICATION_OUTCOMES = ['worked', 'did_not_work', 'different_cause'] as const;
export type VerificationOutcome = (typeof VERIFICATION_OUTCOMES)[number];

/**
 * Whether an outcome has to be explained.
 *
 * "Worked" is one tap and needs no words: the reader is saying the fix
 * did the job, and there is nothing more to say. The other two are a
 * claim that the article is wrong (the fix did not apply, or the problem
 * was something else), and a claim without a reason is not something the
 * author can act on. So a note is required with them, and the API refuses
 * one that arrives without it.
 *
 * The rule is here rather than at each call site, so the API and the page
 * that offers the three buttons cannot disagree about which of them need
 * a note.
 */
export function requiresNote(outcome: VerificationOutcome): boolean {
  return outcome !== 'worked';
}

/** What the reader is told when they have to say why. */
export const VERIFICATION_NOTE_REQUIRED =
  'Tell us what happened: a note is required when the fix did not work.';

export const TAG_KINDS = [
  'technology',
  'category',
  'error_code',
  'environment',
  'layer',
  'freeform',
] as const;
export type TagKind = (typeof TAG_KINDS)[number];

/** The lifecycle states a project can be in. */
export const PROJECT_STATUSES = ['active', 'paused', 'maintenance', 'retired'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/**
 * The most tags one article may carry.
 *
 * Every tag on an article is a row that has to be written, resolved to an
 * id and joined, so the number of tags is the cost of the article. Twenty
 * is well above what the articles in the knowledge base carry (the busiest
 * has eleven) and below the point where the tags stop describing the
 * article and start describing the author's filing system.
 */
export const ARTICLE_MAX_TAGS = 20;

/**
 * The most technologies a project may list, and the longest one of them.
 *
 * The same reasoning as the tags: a list that nobody reads past the first
 * few entries is not information, and each entry is a row in an array
 * column that every project list has to carry.
 */
export const PROJECT_MAX_TECH_STACK = 50;
export const PROJECT_TECH_STACK_MAX_LENGTH = 200;

/**
 * The most comments one page of a thread holds.
 *
 * A thread is read whole, by everybody, for as long as the article
 * exists, so a thread that grows without limit is a read that grows
 * without limit, and the read is paid by every reader rather than by
 * whoever posted. Two hundred is well above a real discussion: the
 * busiest thread in the knowledge base holds five.
 *
 * The number is a page, not a ceiling on the thread. A thread longer
 * than this is read a page at a time, and the oldest are the ones
 * dropped, because they are the ones a reader is least likely to want.
 */
export const COMMENT_THREAD_MAX = 200;

/**
 * Default classification when the author does not choose one.
 *
 * An article attributed to a client defaults to `client_internal`; one with
 * no client defaults to `general_knowledge`.
 */
export function defaultClassification(hasClient: boolean): DataClassification {
  return hasClient ? 'client_internal' : 'general_knowledge';
}

export const CLASSIFICATION_LABELS: Record<DataClassification, string> = {
  general_knowledge: 'General knowledge',
  client_internal: 'Client internal',
  client_confidential: 'Client confidential',
  secret: 'Secret',
};

/**
 * Short labels for dense surfaces like result cards.
 *
 * The full labels read as "Client internal", which is easy to mistake for
 * something else on a card. These are unambiguous on their own.
 */
export const CLASSIFICATION_SHORT_LABELS: Record<DataClassification, string> = {
  general_knowledge: 'General',
  client_internal: 'Internal',
  client_confidential: 'Confidential',
  secret: 'Secret',
};

/**
 * How sensitive each classification is, least first.
 *
 * The order is what "stricter" means: `secret` is stricter than
 * `client_confidential`, which is stricter than `client_internal`. It is
 * here so that two places which each hold a classification can ask which
 * one to honour without each deciding the order for itself.
 */
export const CLASSIFICATION_SENSITIVITY: Record<DataClassification, number> = {
  general_knowledge: 0,
  client_internal: 1,
  client_confidential: 2,
  secret: 3,
};

/**
 * The stricter of two classifications.
 *
 * Used where a piece of content carries more than one: an attachment
 * holds a classification of its own and inherits one from its article. The
 * stricter of the two is the one to honour: an article that has become
 * restricted takes its files with it, whatever the file recorded when it
 * was uploaded.
 */
export function stricterClassification(
  a: DataClassification,
  b: DataClassification,
): DataClassification {
  return CLASSIFICATION_SENSITIVITY[a] >= CLASSIFICATION_SENSITIVITY[b] ? a : b;
}

/**
 * The classifications whose excerpt is redacted.
 *
 * An excerpt is the symptom text that sits beside an article in a result
 * list, a browse row, or a duplicate check. It is the part that leaks: it
 * is what ends up in a screenshot of a search page, in a pasted dashboard,
 * in a copied ticket. The title is left alone: a redacted title would make
 * the article unfindable, which is not what a handling label is for.
 */
const EXCERPT_MASKED_CLASSIFICATIONS = ['client_confidential', 'secret'] as const;

/**
 * Whether a classification masks its excerpt.
 *
 * The rule lives here rather than at each call site so that every place
 * that surfaces an article as a summary redacts it the same way. A
 * summary built in one module and another built in another have to agree,
 * or the same article leaks in one list and not in the other.
 */
export function masksExcerpt(classification: DataClassification): boolean {
  return (EXCERPT_MASKED_CLASSIFICATIONS as readonly DataClassification[]).includes(
    classification,
  );
}

/**
 * Whether a classification masks the article's body.
 *
 * A masked body comes back blank until the reader asks for it, and the ask
 * is written to the audit log. Only `secret` does this: it is the rung
 * for credentials, tokens and customer data. `client_confidential`
 * withholds the excerpt from the lists but is readable in full once
 * somebody has opened the article deliberately.
 */
export function masksBody(classification: DataClassification): boolean {
  return classification === 'secret';
}

/**
 * Whether a reader may *discover* a `secret` article.
 *
 * This is a rule about where the article turns up, not about what it
 * says. A secret article's body is withheld from everybody who has not
 * asked for it, whoever discovers it, so discovering one never means
 * reading one.
 *
 * Two readers may find one:
 *
 *   - A curator, which is an admin or an editor. A curator holds every
 *     article in the knowledge base, and a secret article a curator
 *     cannot find is a secret article nobody has looked at.
 *   - The author. The person who wrote it knows it is there and knows
 *     what is in it.
 *
 * Everybody else may not. A secret article stays reachable by its id or
 * its slug for any signed-in reader, which is how a curator hands one to
 * somebody: as a link. It does not turn up in search results, in the
 * browse tree, or in a list of articles, because a secret article a
 * reader can find by looking is a secret article that leaks to whoever
 * is looking over their shoulder.
 *
 * The rule is here rather than in the API and the page separately,
 * because the clause in the query and the row on the screen have to
 * agree about the same article.
 */
export function canDiscoverSecret(
  role: Role | undefined,
  readerId: string | undefined,
  authorId: string,
): boolean {
  if (canCurate(role)) return true;
  if (!readerId) return false;
  return readerId === authorId;
}
