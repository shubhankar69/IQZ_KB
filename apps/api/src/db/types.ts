import type {
  ArticleStatus,
  DataClassification,
  Role,
  TagKind,
  VerificationOutcome,
} from '@iqz-kb/shared';
import type { Generated, Selectable } from 'kysely';

/**
 * Row types.
 *
 * Columns with a database default are declared `Generated<T>`. Without it
 * Kysely treats every column as a required insert key, and an insert that
 * omits `id` or `created_at` fails to type-check.
 *
 * `Generated<T>` means: insert may omit it, update may set it, select
 * returns `T`.
 *
 * That last part is why every table also has a `Select` alias below: a
 * row that came *out* of the database has every column, so it is read as
 * `Selectable<Row>` rather than `Row`. The two are different types, and
 * confusing them is how a repository ends up claiming a column might be
 * missing when it cannot be.
 */

/**
 * The audit columns every table carries.
 *
 * Every table in the system has the same six: when the row was written
 * and by whom, when it was last changed and by whom, and when it was
 * deleted and by whom. They are declared once here and mixed into every
 * row type, so a table cannot grow one without the others.
 *
 * `deleted_at` and `deleted_by` are null for a row that is still there.
 * A row that has been deleted is kept, stamped, and hidden from every
 * read by the Row Level Security policies.
 */
interface AuditColumns {
  created_at: Generated<Date>;
  created_by: string | null;
  updated_at: Generated<Date>;
  updated_by: string | null;
  deleted_at: Date | null;
  deleted_by: string | null;
}

interface UserRow extends AuditColumns {
  id: Generated<string>;
  keycloak_sub: string;
  email: string;
  display_name: string;
  role: Generated<Role>;
  /**
   * The role the identity provider asserted. Written by the auth service on
   * every resolve.
   */
  identity_role: Generated<Role | null>;
  /**
   * A role pinned by an administrator. Null for everyone, in which case the
   * role comes from the identity provider's token.
   */
  role_override: Generated<Role | null>;
  is_active: Generated<boolean>;
}

interface ClientRow extends AuditColumns {
  id: Generated<string>;
  slug: string;
  name: string;
  description: Generated<string>;
  is_active: Generated<boolean>;
}

interface ProjectRow extends AuditColumns {
  id: Generated<string>;
  client_id: string;
  slug: string;
  name: string;
  description: Generated<string>;
  repo_url: string | null;
  tech_stack: Generated<string[]>;
  status: Generated<string>;
}

interface UserClientAccessRow extends AuditColumns {
  /**
   * The user the grant is for.
   *
   * The one table where the subject of a row and the actor who made it
   * are different people: an administrator grants a client to a user, so
   * `created_by` is the administrator and this is the user.
   */
  user_id: string;
  client_id: string;
  /** 'keycloak' grants are reconciled from identity-provider groups. */
  source: Generated<'keycloak' | 'manual'>;
}

export interface ArticleRow extends AuditColumns {
  id: Generated<string>;
  /** The author. An article cannot exist without one. */
  created_by: string;
  slug: string;
  title: string;
  symptom: Generated<string>;
  error_signature: Generated<string>;
  error_fingerprint: string | null;
  /**
   * The informative line of the error signature.
   *
   * A generated column: the database derives it from the signature, so
   * there is one rule for it rather than two. It is never written, which
   * is what `Generated` says to the query builder.
   */
  error_fragment: Generated<string>;
  root_cause: Generated<string>;
  solution_md: Generated<string>;
  code_text: Generated<string>;
  classification: Generated<DataClassification>;
  client_id: string | null;
  project_id: string | null;
  version_scope: string | null;
  status: Generated<ArticleStatus>;
  duplicate_of_id: string | null;
  superseded_by_id: string | null;
  published_by: string | null;
  published_at: Date | null;
  view_count: Generated<number>;
  /**
   * How many searches have shown this article, and how many of those
   * were clicked. They are counters on the article because the search
   * ranks by them, and a search that had to count them would cost more
   * the more searches anybody had run.
   */
  impression_count: Generated<number>;
  click_count: Generated<number>;
}

interface CodeBlockRow extends AuditColumns {
  id: Generated<string>;
  article_id: string;
  position: number;
  language: Generated<string>;
  content: string;
  content_hash: string;
}

interface AttachmentRow extends AuditColumns {
  id: Generated<string>;
  /** The uploader. */
  created_by: string;
  article_id: string;
  filename: string;
  mime_type: string;
  size_bytes: string | number;
  storage_key: string;
  checksum: string | null;
  extracted_text: Generated<string>;
  classification: Generated<DataClassification>;
  scan_status: Generated<'pending' | 'clean' | 'flagged' | 'blocked'>;
  status: Generated<'pending' | 'ready' | 'failed'>;
}

interface VerificationRow extends AuditColumns {
  id: Generated<string>;
  /** The developer who reported on the fix. */
  created_by: string;
  article_id: string;
  outcome: VerificationOutcome;
  note: Generated<string>;
}

interface CommentRow extends AuditColumns {
  id: Generated<string>;
  /** The developer who wrote the comment. */
  created_by: string;
  article_id: string;
  parent_id: string | null;
  body_md: string;
}

interface RevisionRow extends AuditColumns {
  id: Generated<string>;
  /** The developer who wrote this revision. */
  created_by: string;
  article_id: string;
  revision: number;
  snapshot: Record<string, unknown>;
  edit_summary: Generated<string>;
}

interface BookmarkRow extends AuditColumns {
  /** The developer the bookmark belongs to. */
  created_by: string;
  article_id: string;
}

interface TagRow extends AuditColumns {
  id: Generated<string>;
  slug: string;
  display_name: string;
  kind: Generated<TagKind>;
  is_canonical: Generated<boolean>;
}

interface TagAliasRow extends AuditColumns {
  /**
   * The name that was merged away, recorded as a slug.
   *
   * Not a reference to the tag row it used to be: the merge deletes that
   * row, and an alias that goes with it records nothing.
   */
  alias_slug: string;
  canonical_tag_id: string;
}

interface TagSimilarityIgnoreRow extends AuditColumns {
  /** The free-form tag that resembles the curated one. */
  tag_id: string;
  /** The curated tag it resembles. */
  canonical_tag_id: string;
}

interface ArticleTagRow extends AuditColumns {
  article_id: string;
  tag_id: string;
  source: Generated<'author' | 'auto_extracted' | 'suggested'>;
}

interface SearchQueryRow extends AuditColumns {
  id: Generated<string>;
  created_by: string | null;
  raw_query: string;
  normalized_query: string;
  query_kind: Generated<'text' | 'stack_trace' | 'error_code'>;
  filters: Generated<Record<string, unknown>>;
  result_count: Generated<number>;
}

interface ImpressionRow extends AuditColumns {
  query_id: string;
  article_id: string;
  position: number;
  clicked: Generated<boolean>;
}

/**
 * A reader opening an article.
 *
 * The row is a record of an arrival, not of a change: reading an article
 * does not alter it. The hour it falls in is what keeps the count honest.
 * One reader counts once an hour, however many times the page is reloaded.
 */
interface ArticleViewRow extends AuditColumns {
  id: Generated<string>;
  article_id: string;
  /** The reader. */
  user_id: string;
  /** The hour the view falls in. */
  viewed_hour: Generated<Date>;
}

/**
 * A share link for a secret article.
 *
 * The row is the link's authority minus the token: the token itself is
 * never stored, only its SHA-256, so a read of this table does not hand
 * anybody a working link. A revoked link is a soft-deleted row, the same
 * shape a revoked grant has.
 */
interface ArticleShareLinkRow extends AuditColumns {
  id: Generated<string>;
  article_id: string;
  /** SHA-256 of the token, in hex. */
  token_hash: string;
}

/**
 * The audit log.
 *
 * The one table that does not carry the audit columns: a log row is an
 * immutable record of something that happened, and the database refuses to
 * update or delete one. "When was this last changed" has no answer.
 */
interface AuditLogRow {
  id: Generated<string>;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  meta: Generated<Record<string, unknown>>;
  created_at: Generated<Date>;
}

export interface Database {
  users: UserRow;
  clients: ClientRow;
  projects: ProjectRow;
  user_client_access: UserClientAccessRow;
  articles: ArticleRow;
  article_code_blocks: CodeBlockRow;
  attachments: AttachmentRow;
  verifications: VerificationRow;
  comments: CommentRow;
  article_revisions: RevisionRow;
  bookmarks: BookmarkRow;
  tags: TagRow;
  tag_aliases: TagAliasRow;
  tag_similarity_ignores: TagSimilarityIgnoreRow;
  article_tags: ArticleTagRow;
  search_queries: SearchQueryRow;
  article_impressions: ImpressionRow;
  article_views: ArticleViewRow;
  article_share_links: ArticleShareLinkRow;
  audit_log: AuditLogRow;
}

/**
 * Rows as they come back from a select.
 *
 * Every column is present, so `Generated<T>` resolves to `T`.
 */
export type UserSelect = Selectable<UserRow>;
export type ClientSelect = Selectable<ClientRow>;
export type ProjectSelect = Selectable<ProjectRow>;
export type ArticleSelect = Selectable<ArticleRow>;
export type ArticleShareLinkSelect = Selectable<ArticleShareLinkRow>;
export type AttachmentSelect = Selectable<AttachmentRow>;
export type CommentSelect = Selectable<CommentRow>;
export type TagSelect = Selectable<TagRow>;
export type SearchQuerySelect = Selectable<SearchQueryRow>;
