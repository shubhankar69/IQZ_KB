import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ARTICLE_STATUSES,
  DASHBOARD_BUCKETS,
  DASHBOARD_RANGES,
  DATA_CLASSIFICATIONS,
  PROJECT_STATUSES,
  ROLES,
  TAG_KINDS,
  TAG_SOURCES,
  VERIFICATION_OUTCOMES,
  type AdminUser,
  type Article,
  type ArticleHealthEntry,
  type ArticleRevision,
  type ArticleStatus,
  type ArticleSummary,
  type Attachment,
  type AuditEntry,
  type AuditLogPage,
  type BrowseClient,
  type BrowseGroup,
  type BrowseTree,
  type ClientAccessGrant,
  type ClientSummary,
  type CodeBlock,
  type Comment,
  type CommentPage,
  type CoverageEntry,
  type DashboardArticleHealth,
  type DashboardBucket,
  type DashboardContributor,
  type DashboardContributors,
  type DashboardRange,
  type DashboardReadership,
  type DashboardReadershipEntry,
  type DashboardScope,
  type DashboardSummary,
  type DashboardTimeseries,
  type DashboardTimeseriesPoint,
  type IgnoredTagSimilarity,
  type ProjectSummary,
  type RelatedArticle,
  type Tag,
  type TagNearDuplicate,
  type UnmetDemandEntry,
  type Verification,
  type VerificationNote,
} from '../../shared';

/**
 * The response bodies.
 *
 * These classes describe what the API sends back. They mirror the
 * interfaces in `src/shared`, which is where the shapes are
 * written down once and shared with the SPA.
 *
 * They are written out here rather than imported from the shared code
 * for one reason: the shared code is a plain TypeScript library that
 * the browser bundle imports, and the schema decorators belong to
 * `@nestjs/swagger`, which has no business in a browser bundle.
 *
 * Every class here declares `implements` against the shared interface
 * it mirrors. That is what keeps the two copies from drifting: the
 * compiler refuses the build if a field is renamed in one place and not
 * the other, or if a type changes. The documentation is therefore
 * checked by the same build that checks the code.
 *
 * The classes are flat rather than layered. `Article` is a superset of
 * `ArticleSummary` in the shared package, and the two are separate
 * classes here rather than one extending the other, because the summary
 * is returned by a dozen routes that never return the extra fields, and
 * a schema that lists fields a route does not send is worse than a
 * little repetition.
 */

/** An example uuid, used where a real one would only be noise. */
const UUID_EXAMPLE = '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c';

/** An example instant, in the ISO 8601 form the API sends. */
const DATE_TIME_EXAMPLE = '2026-01-15T10:30:00.000Z';

/* -------------------------------------------------------------------------
 * Users and access
 * ---------------------------------------------------------------------- */

/**
 * A user, as the admin console sees them.
 */
export class AdminUserDto implements AdminUser {
  @ApiProperty({ description: 'The user id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: 'The email address the identity provider holds.', format: 'email', example: 'dev@iqz.test' })
  email!: string;

  @ApiProperty({ description: 'The name shown beside the user.', example: 'Dev Eloper' })
  displayName!: string;

  @ApiProperty({
    description:
      'The role in force. Roles normally come from the identity provider, ' +
      'but an administrator can pin one locally.',
    enum: [...ROLES],
    example: 'developer',
  })
  role!: AdminUser['role'];

  @ApiProperty({
    description: 'True when an administrator has pinned the role locally.',
    example: false,
  })
  roleOverridden!: boolean;

  @ApiProperty({
    description: 'False when the account has been deactivated. A deactivated account cannot sign in.',
    example: true,
  })
  isActive!: boolean;

  @ApiProperty({
    description: 'The ids of the clients this user has been granted.',
    type: [String],
    format: 'uuid',
    example: [],
  })
  clientIds!: string[];

  @ApiProperty({ description: 'How many articles this user has written.', example: 12 })
  articleCount!: number;

  @ApiProperty({ description: 'How many verifications this user has left.', example: 4 })
  verificationCount!: number;

  @ApiProperty({ description: 'When the account was created.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  createdAt!: string;
}

/**
 * A user's access to one client.
 */
export class ClientAccessGrantDto implements ClientAccessGrant {
  @ApiProperty({ description: 'The user the grant is for.', format: 'uuid', example: UUID_EXAMPLE })
  userId!: string;

  @ApiProperty({ description: 'The client the grant is for.', format: 'uuid', example: UUID_EXAMPLE })
  clientId!: string;

  @ApiProperty({ description: "The client's name.", example: 'Northwind' })
  clientName!: string;

  @ApiProperty({ description: "The client's slug.", example: 'northwind' })
  clientSlug!: string;

  @ApiProperty({
    description:
      'Where the grant comes from. A `keycloak` grant is reconciled from ' +
      'the identity provider\'s groups on every sign-in, so it cannot be ' +
      'revoked here. A `manual` grant can.',
    enum: ['keycloak', 'manual'],
    example: 'manual',
  })
  source!: ClientAccessGrant['source'];

  @ApiProperty({ description: 'When the grant was made.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  createdAt!: string;
}

/* -------------------------------------------------------------------------
 * Clients and projects
 * ---------------------------------------------------------------------- */

/**
 * A client.
 */
export class ClientSummaryDto implements ClientSummary {
  @ApiProperty({ description: 'The client id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({
    description:
      "The client's slug. It is the join between an identity provider " +
      'group and a client, and it does not change once the client exists.',
    example: 'northwind',
  })
  slug!: string;

  @ApiProperty({ description: "The client's name.", example: 'Northwind' })
  name!: string;

  @ApiProperty({ description: 'What the client is and what is worked on for them.', example: 'Retail logistics.' })
  description!: string;

  @ApiPropertyOptional({ description: 'How many projects the client has.', example: 3 })
  projectCount?: number;

  @ApiPropertyOptional({ description: 'How many articles the client holds.', example: 42 })
  articleCount?: number;

  @ApiPropertyOptional({
    description: 'False when the client has been retired. A retired client is hidden from the ordinary lists.',
    example: true,
  })
  isActive?: boolean;
}

/**
 * A project.
 */
export class ProjectSummaryDto implements ProjectSummary {
  @ApiProperty({ description: 'The project id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: 'The client the project belongs to.', format: 'uuid', example: UUID_EXAMPLE })
  clientId!: string;

  @ApiProperty({
    description:
      "The project's address inside its client. It is the join between an " +
      'identity provider group and a project, and it is fixed once the ' +
      'project exists.',
    example: 'checkout-service',
  })
  slug!: string;

  @ApiProperty({ description: "The project's name.", example: 'Checkout service' })
  name!: string;

  @ApiProperty({ description: 'What the project is.', example: 'The web checkout.' })
  description!: string;

  @ApiProperty({
    description: 'The repository the project lives in.',
    nullable: true,
    type: String,
    example: 'https://git.example.com/northwind/checkout-service',
  })
  repoUrl!: string | null;

  @ApiProperty({
    description: 'The technologies the project is built with.',
    type: [String],
    example: ['Spring Boot 3.2', 'Postgres 15'],
  })
  techStack!: string[];

  @ApiProperty({
    description:
      'Where the project is in its life. A retired project is not one to ' +
      'put new articles under.',
    enum: [...PROJECT_STATUSES],
    example: 'active',
  })
  status!: ProjectSummary['status'];

  @ApiPropertyOptional({ description: 'How many articles the project holds.', example: 18 })
  articleCount?: number;
}

/* -------------------------------------------------------------------------
 * Tags
 * ---------------------------------------------------------------------- */

/**
 * A tag.
 */
export class TagDto implements Tag {
  @ApiProperty({ description: 'The tag id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: "The tag's address in filter URLs.", example: 'spring-boot' })
  slug!: string;

  @ApiProperty({ description: 'The name a reader sees.', example: 'Spring Boot' })
  displayName!: string;

  @ApiProperty({
    description:
      'What the tag classifies. `freeform` is a tag the detector or an ' +
      'author invented; the rest are curated.',
    enum: [...TAG_KINDS],
    example: 'technology',
  })
  kind!: Tag['kind'];

  @ApiProperty({
    description: 'True for a curated tag. A free-form tag is not canonical.',
    example: true,
  })
  isCanonical!: boolean;

  @ApiPropertyOptional({
    description: 'How many articles carry the tag. Absent on a tag read on its own.',
    example: 17,
  })
  usageCount?: number;

  @ApiPropertyOptional({
    description:
      'How the tag came to be on the article it is attached to. Present on ' +
      'the tags of an article, and absent on a tag read on its own.',
    enum: [...TAG_SOURCES],
    example: 'author',
  })
  source?: Tag['source'];
}

/**
 * A free-form tag that closely resembles a canonical one.
 */
export class TagNearDuplicateDto implements TagNearDuplicate {
  @ApiProperty({ description: 'The free-form tag.', type: TagDto })
  tag!: Tag;

  @ApiProperty({ description: 'The canonical tag it resembles.', type: TagDto })
  canonical!: Tag;

  @ApiProperty({
    description: 'The trigram similarity between the two, from 0 to 1.',
    example: 0.82,
  })
  similarity!: number;
}

/**
 * A pair a curator has decided is not worth merging.
 */
export class IgnoredTagSimilarityDto implements IgnoredTagSimilarity {
  @ApiProperty({ description: 'The free-form tag.', type: TagDto })
  tag!: Tag;

  @ApiProperty({ description: 'The canonical tag it resembles.', type: TagDto })
  canonical!: Tag;
}

/* -------------------------------------------------------------------------
 * Articles
 * ---------------------------------------------------------------------- */

/**
 * A block of code inside an article.
 */
class CodeBlockDto implements CodeBlock {
  @ApiProperty({ description: 'The code block id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: 'The order the block appears in, counting from zero.', example: 0 })
  position!: number;

  @ApiProperty({ description: 'The language the block is written in.', example: 'java' })
  language!: string;

  @ApiProperty({ description: 'The code itself.', example: 'public void close() {}' })
  content!: string;
}

/**
 * A file attached to an article.
 */
class AttachmentDto implements Attachment {
  @ApiProperty({ description: 'The attachment id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: 'The name the file was uploaded under.', example: 'heap-dump.hprof' })
  filename!: string;

  @ApiProperty({ description: 'The media type of the file.', example: 'application/octet-stream' })
  mimeType!: string;

  @ApiProperty({ description: 'The size of the file, in bytes.', example: 1048576 })
  sizeBytes!: number;

  @ApiProperty({
    description:
      'How sensitive the file is. The stricter of the file\'s own ' +
      'classification and its article\'s is the one that is honoured.',
    enum: [...DATA_CLASSIFICATIONS],
    example: 'client_internal',
  })
  classification!: Attachment['classification'];

  @ApiProperty({
    description: 'Where the secret scan has got to with the file.',
    enum: ['pending', 'clean', 'flagged', 'blocked'],
    example: 'clean',
  })
  scanStatus!: Attachment['scanStatus'];

  @ApiProperty({
    description: 'Whether the file is available to download.',
    enum: ['pending', 'ready', 'failed'],
    example: 'ready',
  })
  status!: Attachment['status'];

  @ApiProperty({ description: 'When the file was uploaded.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  createdAt!: string;

  @ApiPropertyOptional({
    description:
      'A signed download URL. Present only for a `secret` attachment, and ' +
      'only after an audited reveal.',
    type: String,
    example: 'https://storage.example.com/iqz-kb/attachments/heap-dump.hprof?X-Amz-Signature=...',
  })
  downloadUrl?: string;
}

/**
 * An article, as a list shows it.
 *
 * The summary is the shape that leaks: it is what a result list, a
 * browse row and a duplicate check all print. The excerpt is withheld
 * when the classification masks it, and the title is not, because a
 * redacted title would make the article unfindable.
 */
export class ArticleSummaryDto implements ArticleSummary {
  @ApiProperty({ description: 'The article id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: "The article's address in URLs.", example: 'connection-pool-exhausted' })
  slug!: string;

  @ApiProperty({ description: 'The title.', example: 'Connection pool exhausted under load' })
  title!: string;

  @ApiProperty({
    description:
      'The symptom, as an excerpt. Empty when the classification masks ' +
      'the excerpt; see `excerptRestricted`.',
    example: 'HikariPool-1 - Connection is not available, request timed out after 30000ms.',
  })
  symptom!: string;

  @ApiProperty({
    description:
      'How sensitive the article is. A handling label rather than an ' +
      'audience: who may read the article is decided by its client and ' +
      'the reader\'s grants. `secret` is the exception: its body is ' +
      'withheld until it is revealed, and it turns up in the lists for a ' +
      'curator and its author only.',
    enum: [...DATA_CLASSIFICATIONS],
    example: 'client_internal',
  })
  classification!: ArticleSummary['classification'];

  @ApiProperty({
    description: 'Where the article is in its life.',
    enum: [...ARTICLE_STATUSES],
    example: 'published',
  })
  status!: ArticleSummary['status'];

  @ApiProperty({
    description:
      'Which client the issue came from. A developer reads an article ' +
      'only for the clients they have been granted.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  clientId!: string | null;

  @ApiProperty({
    description:
      'Which project the issue came from. Its client decides who may read ' +
      'the article.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  projectId!: string | null;

  @ApiProperty({ description: 'The tags on the article.', type: [TagDto] })
  tags!: Tag[];

  @ApiProperty({
    description:
      'The versions the fix was verified against, comma separated. ' +
      'Empty when it has not been stated.',
    nullable: true,
    type: String,
    example: 'Spring Boot 3.2.x, Postgres 15',
  })
  versionScope!: string | null;

  @ApiProperty({ description: 'How many readers said the fix worked.', example: 7 })
  workedCount!: number;

  @ApiProperty({ description: 'How many readers were asked.', example: 9 })
  totalCount!: number;

  @ApiProperty({
    description: 'When the article was published.',
    nullable: true,
    type: String,
    format: 'date-time',
    example: DATE_TIME_EXAMPLE,
  })
  publishedAt!: string | null;

  @ApiProperty({ description: 'When the article was last changed.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  updatedAt!: string;

  @ApiPropertyOptional({
    description:
      'The id of the author. Present on the lists that resolve it, and ' +
      'absent on the ones that do not.',
    type: String,
    format: 'uuid',
    example: UUID_EXAMPLE,
  })
  authorId?: string;

  @ApiPropertyOptional({
    description:
      "The author's name, by display name. Present only when a name " +
      'resolved.',
    type: String,
    example: 'Dev Eloper',
  })
  authorName?: string;

  @ApiProperty({
    description:
      'Whether the excerpt was withheld because the classification masks it.',
    example: false,
  })
  excerptRestricted!: boolean;
}

/**
 * An article, in full.
 */
export class ArticleDto implements Article {
  @ApiProperty({ description: 'The article id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: "The article's address in URLs.", example: 'connection-pool-exhausted' })
  slug!: string;

  @ApiProperty({ description: 'The title.', example: 'Connection pool exhausted under load' })
  title!: string;

  @ApiProperty({
    description:
      'The symptom, in full. The article page is a deliberate read of the ' +
      'whole article, so the excerpt is shown even where a list would ' +
      'redact it.',
    example: 'HikariPool-1 - Connection is not available, request timed out after 30000ms.',
  })
  symptom!: string;

  @ApiProperty({
    description: 'How sensitive the article is.',
    enum: [...DATA_CLASSIFICATIONS],
    example: 'client_internal',
  })
  classification!: Article['classification'];

  @ApiProperty({ description: 'Where the article is in its life.', enum: [...ARTICLE_STATUSES], example: 'published' })
  status!: Article['status'];

  @ApiProperty({
    description: 'Which client the issue came from.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  clientId!: string | null;

  @ApiProperty({
    description: 'Which project the issue came from.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  projectId!: string | null;

  @ApiProperty({ description: 'The tags on the article.', type: [TagDto] })
  tags!: Tag[];

  @ApiProperty({
    description: 'The versions the fix was verified against.',
    nullable: true,
    type: String,
    example: 'Spring Boot 3.2.x, Postgres 15',
  })
  versionScope!: string | null;

  @ApiProperty({ description: 'How many readers said the fix worked.', example: 7 })
  workedCount!: number;

  @ApiProperty({ description: 'How many readers were asked.', example: 9 })
  totalCount!: number;

  @ApiProperty({
    description: 'When the article was published.',
    nullable: true,
    type: String,
    format: 'date-time',
    example: DATE_TIME_EXAMPLE,
  })
  publishedAt!: string | null;

  @ApiProperty({ description: 'When the article was last changed.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  updatedAt!: string;

  @ApiProperty({ description: 'The id of the author.', format: 'uuid', example: UUID_EXAMPLE })
  authorId!: string;

  @ApiPropertyOptional({
    description: "The author's name, by display name.",
    type: String,
    example: 'Dev Eloper',
  })
  authorName?: string;

  @ApiProperty({
    description: 'Whether the excerpt was withheld because the classification masks it.',
    example: false,
  })
  excerptRestricted!: boolean;

  @ApiProperty({
    description:
      'The error signature, in full. Empty when the body was withheld ' +
      'because the article is `secret`.',
    example: 'java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available',
  })
  errorSignature!: string;

  @ApiProperty({
    description:
      'The fingerprint of the error signature: the hash two signatures are ' +
      'compared by. Null when the article has no error signature.',
    nullable: true,
    type: String,
    example: '9f2b1c0d4e5f60718293a4b5c6d7e8f9',
  })
  errorFingerprint!: string | null;

  @ApiProperty({
    description: 'The root cause. Empty when the body was withheld.',
    example: 'The pool was sized for a single instance and the deployment runs three.',
  })
  rootCause!: string;

  @ApiProperty({
    description: 'The fix, as Markdown. Empty when the body was withheld.',
    example: 'Raise `maximum-pool-size` to 30 and add a liveness probe on the pool.',
  })
  solutionMd!: string;

  @ApiProperty({
    description: 'The article this one duplicates, if it is a duplicate.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  duplicateOfId!: string | null;

  @ApiProperty({
    description: 'The article that replaced this one, if it was superseded.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  supersededById!: string | null;

  @ApiProperty({ description: 'When the article was written.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  createdAt!: string;

  @ApiProperty({ description: 'How many times the article has been opened.', example: 214 })
  viewCount!: number;

  @ApiProperty({ description: 'The code blocks in the article.', type: [CodeBlockDto] })
  codeBlocks!: CodeBlock[];

  @ApiProperty({ description: 'The files attached to the article.', type: [AttachmentDto] })
  attachments!: Attachment[];

  @ApiPropertyOptional({
    description:
      'Whether the body was withheld because the classification masks it. ' +
      'Present, and true, only on a `secret` article read without a reveal.',
    example: true,
  })
  contentRestricted?: boolean;
}

/**
 * An article listed under another one.
 */
export class RelatedArticleDto implements RelatedArticle {
  @ApiProperty({ description: 'The article id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: "The article's address in URLs.", example: 'connection-pool-exhausted' })
  slug!: string;

  @ApiProperty({ description: 'The title.', example: 'Connection pool exhausted under load' })
  title!: string;

  @ApiProperty({ description: 'The symptom, as an excerpt.', example: 'HikariPool-1 - Connection is not available.' })
  symptom!: string;

  @ApiProperty({ description: 'How sensitive the article is.', enum: [...DATA_CLASSIFICATIONS], example: 'client_internal' })
  classification!: RelatedArticle['classification'];

  @ApiProperty({ description: 'Where the article is in its life.', enum: [...ARTICLE_STATUSES], example: 'published' })
  status!: RelatedArticle['status'];

  @ApiProperty({ description: 'Which client the issue came from.', nullable: true, type: String, format: 'uuid', example: null })
  clientId!: string | null;

  @ApiProperty({ description: 'Which project the issue came from.', nullable: true, type: String, format: 'uuid', example: null })
  projectId!: string | null;

  @ApiProperty({ description: 'The tags on the article.', type: [TagDto] })
  tags!: Tag[];

  @ApiProperty({ description: 'The versions the fix was verified against.', nullable: true, type: String, example: null })
  versionScope!: string | null;

  @ApiProperty({ description: 'How many readers said the fix worked.', example: 7 })
  workedCount!: number;

  @ApiProperty({ description: 'How many readers were asked.', example: 9 })
  totalCount!: number;

  @ApiProperty({ description: 'When the article was published.', nullable: true, type: String, format: 'date-time', example: DATE_TIME_EXAMPLE })
  publishedAt!: string | null;

  @ApiProperty({ description: 'When the article was last changed.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  updatedAt!: string;

  @ApiProperty({
    description: 'Whether the excerpt was withheld because the classification masks it.',
    example: false,
  })
  excerptRestricted!: boolean;

  @ApiProperty({
    description:
      'Why the article is listed under the one being read. `same_signature` ' +
      'is the same error verbatim, `similar_signature` is the same error ' +
      'with the frames moved, and `similar_title` is the same problem in ' +
      'different words.',
    enum: ['same_signature', 'similar_signature', 'similar_title'],
    example: 'similar_signature',
  })
  reason!: RelatedArticle['reason'];

  @ApiProperty({
    description:
      'How close the match is, from 0 to 1. An exact fingerprint match is 1.',
    type: Number,
    example: 0.76,
  })
  score!: number;
}

/**
 * One entry in an article's revision history.
 */
export class ArticleRevisionDto implements ArticleRevision {
  @ApiProperty({ description: 'The revision number, counting from 1.', example: 4 })
  revision!: number;

  @ApiProperty({
    description: 'The summary the editor gave for the change.',
    example: 'Corrected the pool size for a three-instance deployment.',
  })
  editSummary!: string;

  @ApiProperty({ description: 'Who made the change, by display name.', example: 'Dev Eloper' })
  editedByName!: string;

  @ApiProperty({ description: 'When the change was made.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  createdAt!: string;
}

/* -------------------------------------------------------------------------
 * Browse
 * ---------------------------------------------------------------------- */

/**
 * A group of articles inside a client: one project, or the client's own.
 */
class BrowseGroupDto implements BrowseGroup {
  @ApiProperty({
    description:
      "The project the articles belong to. Null for the client's own " +
      'articles: the ones that belong to no project.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  projectId!: string | null;

  @ApiProperty({
    description: "The project's name, or 'Client-wide'.",
    example: 'Client-wide',
  })
  name!: string;

  @ApiProperty({ description: 'How many articles the group holds.', example: 12 })
  articleCount!: number;
}

/**
 * A client, with its groups.
 */
class BrowseClientDto implements BrowseClient {
  @ApiProperty({ description: 'The client id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: "The client's slug.", example: 'northwind' })
  slug!: string;

  @ApiProperty({ description: "The client's name.", example: 'Northwind' })
  name!: string;

  @ApiProperty({ description: 'What the client is.', example: 'Retail logistics.' })
  description!: string;

  @ApiProperty({ description: 'How many articles the client holds, across its groups.', example: 42 })
  articleCount!: number;

  @ApiProperty({ description: 'The groups the client holds.', type: [BrowseGroupDto] })
  groups!: BrowseGroup[];
}

/**
 * The shape of the knowledge base.
 */
export class BrowseTreeDto implements BrowseTree {
  @ApiProperty({ description: 'The clients the reader may see.', type: [BrowseClientDto] })
  clients!: BrowseClient[];

  @ApiProperty({
    description: 'The articles that belong to no client: reusable anywhere.',
    type: 'object',
    properties: {
      articleCount: {
        type: 'number',
        description: 'How many articles belong to no client.',
        example: 6,
      },
    },
    example: { articleCount: 6 },
  })
  crossClient!: { articleCount: number };
}

/* -------------------------------------------------------------------------
 * Feedback
 * ---------------------------------------------------------------------- */

/**
 * A note left on an article.
 */
export class CommentDto implements Comment {
  @ApiProperty({ description: 'The comment id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: 'The article the comment is on.', format: 'uuid', example: UUID_EXAMPLE })
  articleId!: string;

  @ApiProperty({ description: 'The id of the user who wrote it.', format: 'uuid', example: UUID_EXAMPLE })
  userId!: string;

  @ApiProperty({ description: 'Who wrote it, by display name.', example: 'Dev Eloper' })
  authorName!: string;

  @ApiProperty({ description: 'The comment itself, as Markdown.', example: 'Worked for us on 3.2.1.' })
  bodyMd!: string;

  @ApiProperty({
    description: 'The comment this one answers, if it is a reply.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  parentId!: string | null;

  @ApiProperty({ description: 'When it was written.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  createdAt!: string;

  @ApiPropertyOptional({
    description:
      'Whether the body was withheld because the article masks its body. ' +
      'Present, and true, only on a comment on a `secret` article read ' +
      'without a reveal.',
    example: true,
  })
  contentRestricted?: boolean;
}

/**
 * A page of the thread on an article.
 *
 * The thread is read by everybody, for as long as the article exists,
 * so it is read a page at a time.
 */
export class CommentPageDto implements CommentPage {
  @ApiProperty({ description: 'The comments on this page, oldest first.', type: [CommentDto] })
  comments!: CommentDto[];

  @ApiProperty({ description: 'How many comments the thread holds in all.', example: 12 })
  total!: number;

  @ApiProperty({
    description: 'Whether there are comments before this page.',
    example: false,
  })
  hasEarlier!: boolean;

  @ApiProperty({
    description: 'Whether there are comments after this page.',
    example: false,
  })
  hasLater!: boolean;
}

/**
 * A note left with a verification that said the fix did not work.
 */
class VerificationNoteDto implements VerificationNote {
  @ApiProperty({ description: 'The note id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: 'Who left it, by display name.', example: 'Dev Eloper' })
  authorName!: string;

  @ApiProperty({
    description: 'The outcome the note was left with.',
    enum: ['did_not_work', 'different_cause'],
    example: 'did_not_work',
  })
  outcome!: VerificationNote['outcome'];

  @ApiProperty({ description: 'Why the fix did not work, in the reader\'s words.', example: 'The pool size is overridden by the deployment chart.' })
  note!: string;

  @ApiProperty({ description: 'When it was left.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  createdAt!: string;
}

/**
 * What the readers said about the fix.
 */
export class VerificationDto implements Verification {
  @ApiProperty({
    description:
      "The requesting user's own outcome. Null when they have not verified " +
      'the fix themselves.',
    nullable: true,
    enum: [...VERIFICATION_OUTCOMES],
    example: 'worked',
  })
  outcome!: Verification['outcome'];

  @ApiProperty({ description: 'How many readers said the fix worked.', example: 7 })
  count!: number;

  @ApiProperty({
    description:
      "The requesting user's own outcome. Null when they have not verified " +
      'the fix themselves.',
    nullable: true,
    enum: [...VERIFICATION_OUTCOMES],
    example: 'worked',
  })
  mine!: Verification['mine'];

  @ApiProperty({
    description:
      'Why the fix did not work, in the words of the readers who said so. ' +
      'Only the verifications whose outcome required an explanation are here.',
    type: [VerificationNoteDto],
  })
  notes!: VerificationNote[];

  @ApiPropertyOptional({
    description:
      'Whether the notes were withheld because the article masks its body. ' +
      'Present, and true, only on a `secret` article read without a ' +
      'reveal. The counts are not withheld.',
    example: true,
  })
  contentRestricted?: boolean;
}

/* -------------------------------------------------------------------------
 * Analytics
 * ---------------------------------------------------------------------- */

/**
 * A question the knowledge base did not answer.
 */
export class UnmetDemandEntryDto implements UnmetDemandEntry {
  @ApiProperty({
    description: 'The question, normalised so that the same question asked twice is one row.',
    example: 'connection pool exhausted',
  })
  normalizedQuery!: string;

  @ApiProperty({ description: 'How many times it has been asked.', example: 29 })
  searchCount!: number;

  @ApiProperty({ description: 'When it was last asked.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  lastSearchedAt!: string;

  @ApiProperty({
    description: 'A few of the raw queries behind the normalised one.',
    type: [String],
    example: ['Connection pool exhausted', 'hikari connection not available'],
  })
  exampleRawQueries!: string[];
}

/**
 * How much of the taxonomy is thinly covered.
 */
export class CoverageEntryDto implements CoverageEntry {
  @ApiProperty({ description: "The tag's slug.", example: 'spring-boot' })
  tagSlug!: string;

  @ApiProperty({ description: "The tag's name.", example: 'Spring Boot' })
  tagName!: string;

  @ApiProperty({ description: 'The kind of thing the tag classifies.', enum: [...TAG_KINDS], example: 'technology' })
  kind!: CoverageEntry['kind'];

  @ApiProperty({ description: 'How many articles carry the tag.', example: 2 })
  articleCount!: number;
}

/**
 * The counts of the articles.
 */
export class DashboardArticleCountsDto {
  @ApiProperty({ description: 'The articles in circulation.', example: 128 })
  published!: number;

  @ApiProperty({ description: 'The articles marked as out of date.', example: 9 })
  outdated!: number;

  @ApiProperty({ description: 'The articles being written.', example: 12 })
  drafts!: number;

  @ApiProperty({ description: 'The articles that were withdrawn.', example: 3 })
  archived!: number;

  @ApiProperty({ description: 'The articles nobody has ever verified.', example: 41 })
  neverVerified!: number;
}

export class DashboardPeriodCountsDto {
  @ApiProperty({ description: 'The articles written in the period.', example: 14 })
  articlesCreated!: number;

  @ApiProperty({ description: 'The articles published in the period.', example: 11 })
  articlesPublished!: number;

  @ApiProperty({ description: 'The searches made in the period.', example: 220 })
  searches!: number;

  @ApiProperty({ description: 'The searches that found nothing.', example: 37 })
  zeroResultSearches!: number;

  @ApiProperty({ description: 'The articles read in the period.', example: 480 })
  views!: number;
}

export class DashboardVerificationCountsDto {
  @ApiProperty({ description: 'The verdicts that said the fix worked.', example: 60 })
  worked!: number;

  @ApiProperty({ description: 'The verdicts that said it did not.', example: 8 })
  didNotWork!: number;

  @ApiProperty({ description: 'The verdicts that said it was a different cause.', example: 5 })
  differentCause!: number;

  @ApiProperty({
    description: 'The share of verdicts that said the fix worked. Zero to one.',
    example: 0.82,
  })
  rate!: number;
}

/**
 * One person in the contributors list.
 */
export class DashboardContributorDto implements DashboardContributor {
  @ApiProperty({ description: 'The person\'s id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({ description: 'The person\'s name.', example: 'Ada Lovelace' })
  displayName!: string;

  @ApiProperty({ description: 'The articles they published in the window.', example: 42 })
  publishedCount!: number;

  @ApiProperty({
    description:
      'The articles they published in each bucket of the window, in the ' +
      'order of the buckets of the response.',
    type: [Number],
    example: [1, 0, 2, 1],
  })
  counts!: number[];
}

/**
 * The contributors list, over a window.
 */
export class DashboardContributorsDto implements DashboardContributors {
  @ApiProperty({ description: 'The window the count is measured over.', enum: DASHBOARD_RANGES, example: '30d' })
  range!: DashboardRange;

  @ApiProperty({ description: 'How wide one bucket is.', enum: DASHBOARD_BUCKETS, example: 'day' })
  bucket!: DashboardBucket;

  @ApiProperty({ description: 'The first moment of the window.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  from!: string;

  @ApiProperty({ description: 'The first moment after the window.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  to!: string;

  @ApiProperty({ description: 'The buckets of the window, first to last.', type: [String] })
  buckets!: string[];

  @ApiProperty({ description: 'The people, most articles first.', type: [DashboardContributorDto] })
  people!: DashboardContributor[];
}

/**
 * The numbers at the top of the dashboard.
 */
export class DashboardSummaryDto implements DashboardSummary {
  @ApiProperty({
    description: 'The window the period counts are measured over.',
    enum: DASHBOARD_RANGES,
    example: '30d',
  })
  range!: DashboardRange;

  @ApiProperty({
    description:
      'Whose activity the period counts cover. `all` is every row and ' +
      '`own` is the caller\'s own rows.',
    enum: ['all', 'own'],
    example: 'all',
  })
  scope!: DashboardScope;

  @ApiProperty({ description: 'The counts of the articles.', type: DashboardArticleCountsDto })
  articles!: DashboardSummary['articles'];

  @ApiProperty({ description: 'The counts of the period.', type: DashboardPeriodCountsDto })
  period!: DashboardSummary['period'];

  @ApiProperty({ description: 'The verdicts on the fixes.', type: DashboardVerificationCountsDto })
  verification!: DashboardSummary['verification'];
}

/**
 * One point of a dashboard series.
 */
export class DashboardTimeseriesPointDto implements DashboardTimeseriesPoint {
  @ApiProperty({ description: 'The first moment of the bucket.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  at!: string;

  @ApiProperty({ description: 'The articles written in the bucket.', example: 2 })
  articlesCreated!: number;

  @ApiProperty({ description: 'The articles published in the bucket.', example: 1 })
  articlesPublished!: number;

  @ApiProperty({ description: 'The searches made in the bucket.', example: 14 })
  searches!: number;

  @ApiProperty({ description: 'The searches that found nothing in the bucket.', example: 3 })
  zeroResultSearches!: number;

  @ApiProperty({ description: 'The articles read in the bucket.', example: 26 })
  views!: number;
}

/**
 * A series of points, one per bucket.
 */
export class DashboardTimeseriesDto implements DashboardTimeseries {
  @ApiProperty({ description: 'The window the series covers.', enum: DASHBOARD_RANGES, example: '30d' })
  range!: DashboardRange;

  @ApiProperty({ description: 'How wide one bucket is.', enum: DASHBOARD_BUCKETS, example: 'day' })
  bucket!: DashboardBucket;

  @ApiProperty({ description: 'The first moment of the window.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  from!: string;

  @ApiProperty({ description: 'The first moment after the window.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  to!: string;

  @ApiProperty({
    description:
      'The first moment the search data covers. The search rows are ' +
      'swept on a retention window, so a longer window has no searches ' +
      'in its earlier part.',
    format: 'date-time',
    example: DATE_TIME_EXAMPLE,
  })
  searchWindowFrom!: string;

  @ApiProperty({ description: 'The points, first to last.', type: [DashboardTimeseriesPointDto] })
  points!: DashboardTimeseriesPoint[];
}

/**
 * One article in the readership list.
 */
export class DashboardReadershipEntryDto implements DashboardReadershipEntry {
  @ApiProperty({ description: 'The article\'s slug.', example: 'hikari-pool-exhausted' })
  slug!: string;

  @ApiProperty({ description: 'The article\'s title.', example: 'Connection pool exhausted' })
  title!: string;

  @ApiProperty({
    description: 'How many times it has been read inside the window.',
    example: 27,
  })
  views!: number;

  @ApiProperty({
    description:
      'The share of verdicts that said the fix worked. Null when nobody ' +
      'has verified it.',
    nullable: true,
    type: Number,
    example: 0.8,
  })
  verificationRate!: number | null;

  @ApiProperty({ description: 'When it was last changed.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  updatedAt!: string;
}

/**
 * The articles people read.
 */
export class DashboardReadershipDto implements DashboardReadership {
  @ApiProperty({
    description: 'The reads inside the window, across the articles in circulation.',
    example: 110,
  })
  totalViews!: number;

  @ApiProperty({
    description: 'The articles read inside the window, most read first.',
    type: [DashboardReadershipEntryDto],
  })
  articles!: DashboardReadershipEntry[];
}

/**
 * One article that needs somebody to look at it.
 */
export class ArticleHealthEntryDto implements ArticleHealthEntry {
  @ApiProperty({ description: 'The article\'s slug.', example: 'hikari-pool-exhausted' })
  slug!: string;

  @ApiProperty({ description: 'The article\'s title.', example: 'Connection pool exhausted' })
  title!: string;

  @ApiProperty({ description: 'The article\'s status.', enum: ARTICLE_STATUSES, example: 'outdated' })
  status!: ArticleStatus;

  @ApiProperty({ description: 'When it was last changed.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  updatedAt!: string;

  @ApiProperty({ description: 'How many times it has been read.', example: 92 })
  views!: number;

  @ApiProperty({ description: 'How many days ago it was last changed.', example: 620 })
  daysSinceUpdate!: number;
}

/**
 * The three lists of articles that need attention.
 */
export class DashboardArticleHealthDto implements DashboardArticleHealth {
  @ApiProperty({
    description: 'The articles that have been marked as out of date.',
    type: [ArticleHealthEntryDto],
  })
  outdated!: ArticleHealthEntry[];

  @ApiProperty({
    description: 'The articles nobody has touched for a long time.',
    type: [ArticleHealthEntryDto],
  })
  stale!: ArticleHealthEntry[];

  @ApiProperty({
    description: 'The articles nobody has verified.',
    type: [ArticleHealthEntryDto],
  })
  neverVerified!: ArticleHealthEntry[];
}

/* -------------------------------------------------------------------------
 * Audit
 * ---------------------------------------------------------------------- */

/**
 * One line of the audit log.
 */
class AuditEntryDto implements AuditEntry {
  @ApiProperty({ description: 'The entry id.', format: 'uuid', example: UUID_EXAMPLE })
  id!: string;

  @ApiProperty({
    description: 'Who did it, by id. Null when the event names no user.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: UUID_EXAMPLE,
  })
  actorId!: string | null;

  @ApiProperty({
    description: "Who did it, by display name. Null when the event names no user.",
    nullable: true,
    type: String,
    example: 'Dev Eloper',
  })
  actorName!: string | null;

  @ApiProperty({
    description:
      'What was done. The full vocabulary is in the shared package: ' +
      '`article.create`, `article.update`, `article.publish`, ' +
      '`article.mark_outdated`, `article.mark_current`, `article.archive`, ' +
      '`article.restore`, `article.delete`, `article.reveal`, ' +
      '`article.escalate`, `client.create`, `client.update`, ' +
      '`client.delete`, `project.create`, `project.update`, ' +
      '`project.delete`, `tag.create`, `tag.update`, `tag.merge`, ' +
      '`tag.ignore_similarity`, `tag.unignore_similarity`, `tag.promote`, ' +
      '`tag.delete`, `user.update`, `access.grant`, `access.revoke`, ' +
      '`attachment.reveal`, `attachment.delete`, `auth.login`, ' +
      '`auth.logout`, `auth.denied`, `audit.read` and `search.read`.',
    example: 'article.publish',
  })
  action!: string;

  @ApiProperty({
    description:
      'What kind of thing was acted on: `article`, `client`, `project`, ' +
      '`tag`, `user`, `attachment` or `session`.',
    enum: ['article', 'client', 'project', 'tag', 'user', 'attachment', 'session'],
    example: 'article',
  })
  entityType!: string;

  @ApiProperty({
    description: 'The id of the thing acted on.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: UUID_EXAMPLE,
  })
  entityId!: string | null;

  @ApiProperty({
    description: 'The title or name of the thing acted on, when it could be resolved.',
    nullable: true,
    type: String,
    example: 'Connection pool exhausted under load',
  })
  entityLabel!: string | null;

  @ApiProperty({
    description:
      'Whatever else the event carried. The shape depends on the action.',
    type: 'object',
    additionalProperties: true,
    example: { name: 'Connection pool exhausted under load' },
  })
  meta!: Record<string, unknown>;

  @ApiProperty({ description: 'When it happened.', format: 'date-time', example: DATE_TIME_EXAMPLE })
  createdAt!: string;
}

/**
 * A page of the audit log.
 */
export class AuditLogPageDto implements AuditLogPage {
  @ApiProperty({ description: 'The entries on this page.', type: [AuditEntryDto] })
  entries!: AuditEntry[];

  @ApiProperty({ description: 'How many entries the filters match in total.', example: 128 })
  total!: number;

  @ApiProperty({ description: 'How many entries this page holds at most.', example: 50 })
  limit!: number;

  @ApiProperty({ description: 'How many entries were skipped before this page.', example: 0 })
  offset!: number;
}
