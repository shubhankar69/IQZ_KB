import type {
  ArticleStatus,
  DataClassification,
  Role,
  TagKind,
  VerificationOutcome,
} from './permissions';
import type { RelatedReason } from './related';
import type { SearchableStatus } from './search';

/** -------------------------------------------------------------------------
 * Users and access
 * ---------------------------------------------------------------------- */

interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  /** Client ids this user may see. Empty for admins, who see everything. */
  clientIds: string[];
}

export interface AuthMeResponse {
  user: SessionUser;
  clients: ClientSummary[];
}

/** -------------------------------------------------------------------------
 * Clients and projects
 * ---------------------------------------------------------------------- */

export interface ClientSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  projectCount?: number;
  articleCount?: number;
  isActive?: boolean;
}

export interface ProjectSummary {
  id: string;
  clientId: string;
  slug: string;
  name: string;
  description: string;
  repoUrl: string | null;
  techStack: string[];
  status: string;
  articleCount?: number;
}

/** -------------------------------------------------------------------------
 * Tags
 * ---------------------------------------------------------------------- */

export interface Tag {
  id: string;
  slug: string;
  displayName: string;
  kind: TagKind;
  isCanonical: boolean;
  usageCount?: number;
  /**
   * How this tag came to be on the article it is attached to.
   *
   * Present on the tags of an article, and absent on a tag read on its own
   * (a tag on its own has no link and so no source).
   */
  source?: TagSource;
}

/**
 * How a tag came to be on an article.
 *
 * The source travels with the link rather than with the tag, because the
 * same tag can arrive two ways on two different articles: an author typed
 * it on one, and the detector found it on another. The distinction is worth
 * keeping (an auto-extracted error code is a machine's high-confidence
 * claim, while a hand-typed one is a person's), so it belongs to the link.
 */
export const TAG_SOURCES = ['author', 'auto_extracted', 'suggested'] as const;
export type TagSource = (typeof TAG_SOURCES)[number];

/** A tag the detector proposes, before the author accepts it. */
export interface DetectedTag {
  slug: string;
  displayName: string;
  kind: TagKind;
  confidence: number;
  /** Present when an existing canonical tag already covers this. */
  existingTagId?: string;
  source: 'auto_extracted' | 'suggested';
}

/**
 * A tag as it is written onto an article.
 *
 * The source says how it arrived, so the API can record it rather than
 * flattening every tag to `author`.
 */
export interface ArticleTagInput {
  slug: string;
  source?: TagSource;
}

/** -------------------------------------------------------------------------
 * Articles
 * ---------------------------------------------------------------------- */

export interface CodeBlock {
  id: string;
  position: number;
  language: string;
  content: string;
}

export interface Attachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  classification: DataClassification;
  scanStatus: 'pending' | 'clean' | 'flagged' | 'blocked';
  status: 'pending' | 'ready' | 'failed';
  createdAt: string;
  /** Present only for `secret` attachments, and only after an audited reveal. */
  downloadUrl?: string;
}

/**
 * The browse tree: clients, the projects under them, and how much each
 * holds.
 *
 * This is the structure of the knowledge base without the articles. The
 * articles themselves are fetched per group, a page at a time, so that
 * opening the browse view costs the shape of the base rather than every
 * article in it.
 */
export interface BrowseGroup {
  /**
   * The project the articles belong to.
   *
   * Null for the client's own articles: the ones that belong to no project.
   */
  projectId: string | null;
  /** The project's name, or "Client-wide". */
  name: string;
  /** How many articles the group holds. */
  articleCount: number;
}

export interface BrowseClient {
  id: string;
  slug: string;
  name: string;
  description: string;
  /** How many articles the client holds, across its groups. */
  articleCount: number;
  groups: BrowseGroup[];
}

export interface BrowseTree {
  clients: BrowseClient[];
  /** The articles that belong to no client: reusable anywhere. */
  crossClient: { articleCount: number };
}

/**
 * One piece of a highlighted excerpt.
 *
 * The excerpt is sent as pieces rather than as one string with markup in
 * it. A string with markup in it has to be parsed by whoever renders it,
 * and a renderer that parses markup it was handed is a renderer that can
 * be handed a script.
 *
 * Each piece is text. The client renders the pieces as text nodes, so
 * whatever an author wrote is shown as the characters they wrote and
 * never as anything the browser acts on.
 */
export interface ExcerptSegment {
  /** The text of this piece, exactly as it is to be shown. */
  text: string;
  /** Whether this piece is one of the words that matched the query. */
  matched: boolean;
}

export interface ArticleSummary {
  id: string;
  slug: string;
  title: string;
  /**
   * The symptom, as an excerpt of the article.
   *
   * Empty when the article's classification masks the excerpt: see
   * `excerptRestricted`.
   */
  symptom: string;
  classification: DataClassification;
  status: ArticleStatus;
  /** Attribution: where the issue came from. Not an access control. */
  clientId: string | null;
  projectId: string | null;
  tags: Tag[];
  versionScope: string | null;
  workedCount: number;
  totalCount: number;
  publishedAt: string | null;
  updatedAt: string;
  /**
   * Who wrote it, by display name.
   *
   * Optional, because a list does not always know: the search results and
   * the duplicate check do not resolve it, and a user with no row in the
   * users table has no name to show. A list that has it says who wrote
   * the thing, which is what a list of other people's work needs: a draft
   * with no author is a draft nobody can chase up.
   */
  authorName?: string;
  /**
   * Who wrote it, by id.
   *
   * The name says who, the id says whether that is you. A row of your own
   * work does not need your name printed beside it, and a row of somebody
   * else's does, so the reader of a list needs to be able to tell the two
   * apart. It is the same id the article itself carries.
   */
  authorId?: string;
  /**
   * The highlighted excerpt of the matched fragment, when the article came
   * from a search.
   *
   * The pieces of it rather than one string: see `ExcerptSegment`.
   */
  headline?: ExcerptSegment[] | null;
  /**
   * What this reader said about the fix, when the list knows it.
   *
   * `null` means the reader has not verified it; `undefined` means the list
   * does not say (the article itself, the duplicate check).
   *
   * The search results carry it because the result list is where a verdict
   * can be given: the reader is looking at a fix they have already tried,
   * and the list is where they answer. It is here rather than in a separate
   * call because a card that cannot say what you already said about it
   * would ask you again.
   */
  myOutcome?: VerificationOutcome | null;
  /**
   * Whether the excerpt was withheld because the classification masks it.
   *
   * The title is always present: a summary with no title is not a summary
   * of anything, and a redacted title would make the article unfindable.
   * The excerpt is the part that leaks, so it is the part that goes.
   */
  excerptRestricted: boolean;
}

export interface Article extends ArticleSummary {
  errorSignature: string;
  errorFingerprint: string | null;
  rootCause: string;
  solutionMd: string;
  authorId: string;
  duplicateOfId: string | null;
  supersededById: string | null;
  createdAt: string;
  viewCount: number;
  codeBlocks: CodeBlock[];
  attachments: Attachment[];
  /**
   * Whether the body was withheld because the classification masks it.
   *
   * Set when the caller did not ask for a reveal. The reader is told so
   * they can ask for one: a refusal without explanation cannot be told
   * apart from a bug.
   */
  contentRestricted?: boolean;
}

/**
 * An article listed under another one, because the two are about the
 * same failure.
 *
 * It is a summary, so it can be rendered the way any other article row
 * is, plus the two things that make it worth listing: why it is there,
 * and how close a match it is.
 */
export interface RelatedArticle extends ArticleSummary {
  /** Why this article is listed under the one being read. */
  reason: RelatedReason;
  /**
   * How close the match is, from 0 to 1.
   *
   * An exact fingerprint match is 1. Everything else is the average of
   * how alike the two error fragments are and how alike the two titles
   * are.
   */
  score: number;
}

/**
 * One entry in an article's revision history.
 *
 * Every write to an article snapshots the row, so the history is the
 * answer to "what did this say last month?". The snapshot body itself is
 * not returned, only what changed, who changed it and when.
 */
export interface ArticleRevision {
  revision: number;
  /** The summary the editor gave for this change. */
  editSummary: string;
  editedByName: string;
  createdAt: string;
}

/** -------------------------------------------------------------------------
 * Search
 * ---------------------------------------------------------------------- */

export type QueryKind = 'text' | 'stack_trace' | 'error_code';

export interface SearchFilters {
  clientId?: string;
  projectId?: string;
  tags?: string[];
  /** Only articles with this status. Absent means both of the searchable ones. */
  status?: SearchableStatus;
  /**
   * Only articles with this classification.
   *
   * Absent means every classification a filter may name: the ones that
   * describe how an article is handled. `secret` is not one of them, and
   * is not one this filter can hold.
   */
  classification?: DataClassification;
  environment?: string;
  layer?: string;
}

export interface SearchResponse {
  query: string;
  kind: QueryKind;
  /** The exception class the classifier extracted, if any. */
  detectedException: string | null;
  results: ArticleSummary[];
  total: number;
  facets: {
    tags: Array<{ slug: string; displayName: string; count: number }>;
    clients: Array<{ id: string; name: string; count: number }>;
    projects: Array<{ id: string; name: string; count: number }>;
  };
  tookMs: number;
}

/** -------------------------------------------------------------------------
 * Share links
 * ---------------------------------------------------------------------- */

/**
 * A link that lets whoever holds it open one `secret` article.
 *
 * Only the links that still work are listed. A revoked link is gone
 * from here: it is on the audit record, but a list of dead links is a
 * list nobody reads.
 */
export interface ShareLink {
  id: string;
  articleId: string;
  createdAt: string;
}

/**
 * A link as it is created.
 *
 * The token is returned once and never again: the database holds its
 * SHA-256, so it cannot be read back out. A link that has been lost is
 * replaced, not recovered.
 */
export interface CreatedShareLink extends ShareLink {
  /** What goes in the link's URL, as `?share=<token>`. */
  token: string;
}

/** -------------------------------------------------------------------------
 * Feedback
 * ---------------------------------------------------------------------- */

export interface Comment {
  id: string;
  articleId: string;
  userId: string;
  authorName: string;
  bodyMd: string;
  parentId: string | null;
  createdAt: string;
  /**
   * Whether the body was withheld because the article masks its body.
   *
   * A `secret` article hides its body, and the thread on it hides its
   * words too: a comment that carries the credential the article was
   * classified as secret for would hand it over through the discussion.
   * The body comes back empty and this says so, because an empty body
   * on its own cannot be told apart from a comment that said nothing.
   */
  contentRestricted?: boolean;
}

/**
 * A page of the thread on an article.
 *
 * The thread is read whole by everybody, for as long as the article
 * exists, so the page is what bounds it. A thread that is read whole is
 * a thread whose size is chosen by whoever posts most, and a thread
 * that grows without limit is a read that grows without limit.
 *
 * The comments are the most recent ones, newest last, so a reply still
 * follows the comment it answers. The oldest are the ones a reader is
 * least likely to want, and they are the ones that are dropped when the
 * thread is longer than the page.
 */
export interface CommentPage {
  /** The comments on this page, oldest first. */
  comments: Comment[];
  /** How many comments the thread holds in all. */
  total: number;
  /** Whether there are comments before this page. */
  hasEarlier: boolean;
  /** Whether there are comments after this page. */
  hasLater: boolean;
}

/**
 * A note left with a verification that said the fix did not work.
 *
 * The note is required with those outcomes, and it is the only thing in
 * the record that says *why*, so it is shown to whoever reads the
 * article next.
 */
export interface VerificationNote {
  id: string;
  /** Who left it. */
  authorName: string;
  outcome: VerificationOutcome;
  note: string;
  createdAt: string;
}

export interface Verification {
  /** The requesting user's own outcome, if they have verified. */
  outcome: VerificationOutcome | null;
  count: number;
  mine: VerificationOutcome | null;
  /** Why the fix did not work, in the words of the readers who said so. */
  notes: VerificationNote[];
  /**
   * Whether the notes were withheld because the article masks its body.
   *
   * The counts are not withheld: how many readers said the fix worked
   * is a number about the fix, and the number is not the thing the
   * classification was raised for. The notes are the words of the
   * readers, and they are the words that would carry the secret.
   */
  contentRestricted?: boolean;
}

/** -------------------------------------------------------------------------
 * Analytics
 * ---------------------------------------------------------------------- */

export interface UnmetDemandEntry {
  normalizedQuery: string;
  searchCount: number;
  lastSearchedAt: string;
  exampleRawQueries: string[];
}

export interface CoverageEntry {
  tagSlug: string;
  tagName: string;
  kind: TagKind;
  articleCount: number;
}

/**
 * How wide the window a dashboard figure is measured over.
 *
 * A dashboard says a number, and a number without a window is not a
 * number: "14 articles written" is a fact about a fortnight and not
 * about the knowledge base. So the window travels with the number.
 */
export type DashboardRange = '30d' | '90d' | '12m';

/**
 * The windows a dashboard may be measured over.
 *
 * The list, so that a controller can refuse a value that is not one of
 * them and a client can be built against the same list.
 */
export const DASHBOARD_RANGES = ['30d', '90d', '12m'] as const;

/**
 * How wide one point of a dashboard series is.
 *
 * A day is the finest the data is kept at, and a month is the coarsest
 * that still says something. The bucket is derived from the range when
 * the caller does not name one.
 */
export type DashboardBucket = 'day' | 'month';

/**
 * How wide one point of a dashboard series may be.
 */
export const DASHBOARD_BUCKETS = ['day', 'month'] as const;

/**
 * Whose numbers these are.
 *
 * `all` is the whole knowledge base and it is what a curator sees.
 * `own` is the caller's own activity and it is what everybody else
 * sees, because the aggregate a developer may read is the one over
 * their own rows.
 */
export type DashboardScope = 'all' | 'own';

/**
 * The numbers at the top of the dashboard.
 *
 * The counts of the articles are of the whole base and are scoped by
 * what the caller may read; the counts of the period are of what
 * happened in it.
 */
export interface DashboardSummary {
  /** The window the period counts are measured over. */
  range: DashboardRange;
  /** Whose activity the period counts cover. */
  scope: DashboardScope;
  articles: {
    published: number;
    outdated: number;
    drafts: number;
    archived: number;
    /** Published or outdated articles nobody has ever verified. */
    neverVerified: number;
  };
  period: {
    articlesCreated: number;
    articlesPublished: number;
    searches: number;
    zeroResultSearches: number;
    views: number;
  };
  verification: {
    worked: number;
    didNotWork: number;
    differentCause: number;
    /** The share of verdicts that say the fix worked. Zero to one. */
    rate: number;
  };
}

/**
 * One point of a dashboard series.
 *
 * A point is a bucket of time and the counts inside it. The counts are
 * of different things and they are on one row because they are read
 * together: the articles written in a week beside the searches that
 * week made is the pair that says whether the work is landing.
 */
export interface DashboardTimeseriesPoint {
  /** The first moment of the bucket. */
  at: string;
  articlesCreated: number;
  articlesPublished: number;
  searches: number;
  zeroResultSearches: number;
  views: number;
}

export interface DashboardTimeseries {
  range: DashboardRange;
  bucket: DashboardBucket;
  /** The first moment of the whole window. */
  from: string;
  /** The first moment after the window. */
  to: string;
  /**
   * The first moment the search data covers.
   *
   * The search rows are swept on a retention window, so a window
   * longer than that window has no searches in its earlier part. The
   * chart draws what is there and says where the data stops, rather
   * than drawing a line of zeroes that reads as nobody searching.
   */
  searchWindowFrom: string;
  points: DashboardTimeseriesPoint[];
}

/**
 * One person in the contributors list.
 *
 * The person who published the articles, not the person who wrote
 * them: an editor who publishes somebody else's draft is the one the
 * article says was published by, and the list is about who put the
 * articles into circulation.
 */
export interface DashboardContributor {
  id: string;
  displayName: string;
  /** The articles they published in the window. */
  publishedCount: number;
  /**
   * The articles they published in each bucket of the window.
   *
   * The counts line up with the buckets of the response, one for one,
   * so the two are read together. A bucket they published nothing in
   * is a zero and not a gap in the list.
   */
  counts: number[];
}

/**
 * The contributors list, over a window.
 */
export interface DashboardContributors {
  range: DashboardRange;
  bucket: DashboardBucket;
  /** The first moment of the window. */
  from: string;
  /** The first moment after the window. */
  to: string;
  /** The buckets of the window, first to last. */
  buckets: string[];
  /** The people, most articles first. */
  people: DashboardContributor[];
}

/**
 * How the fixes are holding up.
 */
export interface DashboardVerifications {
  total: number;
  worked: number;
  didNotWork: number;
  differentCause: number;
  /** The share of verdicts that say the fix worked. Zero to one. */
  rate: number;
  /** Published articles that nobody has verified. */
  unverifiedArticles: number;
}

/**
 * One article in the readership list.
 */
export interface DashboardReadershipEntry {
  slug: string;
  title: string;
  /** How many times it was read inside the window. */
  views: number;
  /** The share of verdicts that said the fix worked. Null when nobody said. */
  verificationRate: number | null;
  updatedAt: string;
}

export interface DashboardReadership {
  totalViews: number;
  articles: DashboardReadershipEntry[];
}

/**
 * One article that needs somebody to look at it.
 */
export interface ArticleHealthEntry {
  slug: string;
  title: string;
  status: ArticleStatus;
  updatedAt: string;
  views: number;
  /** How many days ago the article was last changed. */
  daysSinceUpdate: number;
}

/**
 * The three lists of articles that need attention.
 *
 * They are separate lists rather than one ranked list because they are
 * three different jobs: an article marked outdated says so, an article
 * nobody has touched for a year is probably out of date without anybody
 * knowing, and an article nobody has verified has a fix nobody has
 * tried.
 */
export interface DashboardArticleHealth {
  outdated: ArticleHealthEntry[];
  stale: ArticleHealthEntry[];
  neverVerified: ArticleHealthEntry[];
}

/** -------------------------------------------------------------------------
 * Administration
 * ---------------------------------------------------------------------- */

/**
 * A user, as the admin console sees them.
 *
 * The role in force is `role`. Roles normally come from the identity
 * provider's token, but an administrator can pin one locally. See
 * `roleOverridden`.
 */
export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  /** True when an administrator has pinned the role locally. */
  roleOverridden: boolean;
  isActive: boolean;
  /** Clients this user has been granted. */
  clientIds: string[];
  articleCount: number;
  verificationCount: number;
  createdAt: string;
}

/** A user's access to one client. */
export interface ClientAccessGrant {
  userId: string;
  clientId: string;
  clientName: string;
  clientSlug: string;
  /**
   * `keycloak` grants are reconciled from the identity provider's groups on
   * every sign-in, so they cannot be revoked here. `manual` grants can.
   */
  source: 'keycloak' | 'manual';
  createdAt: string;
}

/** One line of the audit log. */
export interface AuditEntry {
  id: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  /** The title or name of the thing acted on, when it can be resolved. */
  entityLabel: string | null;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface AuditLogPage {
  entries: AuditEntry[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * A free-form tag that closely resembles a canonical one.
 *
 * This is the taxonomy rot the admin console exists to clean up: two tags
 * that mean the same thing, each on a different set of articles.
 */
export interface TagNearDuplicate {
  tag: Tag;
  canonical: Tag;
  /** Trigram similarity, 0 to 1. */
  similarity: number;
}

/**
 * A pair a curator has decided is not worth merging.
 *
 * The pair is kept so that the decision is not asked again, and so that
 * it can be taken back.
 */
export interface IgnoredTagSimilarity {
  tag: Tag;
  canonical: Tag;
}
