import type {
  ArticleStatus,
  Attachment,
  CodeBlock,
  DataClassification,
  Tag,
} from '../../shared';

/**
 * The article domain's types.
 *
 * They are in their own file because more than one class uses them: the
 * repository takes the filters, the mapper takes the counts and the
 * parts, and the service takes both. Defining them inside one of those
 * classes made the others import it for a type, which is how a service
 * ends up depending on a repository for something that is not the
 * repository's concern.
 */

/** How an article list is filtered. */
export interface ArticleListFilters {
  clientId?: string;
  projectId?: string;
  status?: ArticleStatus;
  limit?: number;
  offset?: number;
}

/** How many developers confirmed a fix, and how many were asked. */
export interface VerificationCounts {
  worked: number;
  total: number;
}

/** The counts of an article nobody has verified. */
export const NO_VERIFICATIONS: VerificationCounts = { worked: 0, total: 0 };

/** The pieces of an article that are loaded alongside its row. */
export interface ArticleParts {
  tags: Tag[];
  counts: VerificationCounts;
  codeBlocks: CodeBlock[];
  attachments: Attachment[];
  authorName?: string;
  /**
   * Whether the caller asked to see restricted content. A `secret` article
   * read without it comes back masked.
   */
  reveal: boolean;
}

/**
 * The columns of an article that a summary is built from.
 *
 * A summary needs the title, the attribution and the dates, and it does
 * not need the body. An article row is a wide one (the generated search
 * vectors are most of it), so the columns are named rather than taken
 * with `selectAll`, and a query that only wants a summary says which
 * columns it wants.
 */
export interface ArticleSummaryRow {
  id: string;
  slug: string;
  title: string;
  symptom: string;
  classification: DataClassification;
  status: ArticleStatus;
  client_id: string | null;
  project_id: string | null;
  version_scope: string | null;
  published_at: Date | null;
  updated_at: Date;
}

/**
 * The columns of an article that a summary is built from, as SQL.
 *
 * The summary is what most of the article reads return, and two of the
 * queries that find them are written as raw SQL, so the columns are
 * named in one place and both use it. Naming them here rather than in
 * each query is what keeps the two from drifting apart.
 */
export const ARTICLE_SUMMARY_COLUMNS = [
  'id',
  'slug',
  'title',
  'symptom',
  'classification',
  'status',
  'client_id',
  'project_id',
  'version_scope',
  'published_at',
  'updated_at',
] as const;

/**
 * A candidate for the related list, with the signals that matched it.
 *
 * The similarities come back as numbers, not as a verdict: the verdict
 * is made in one place, in `relatedVerdict`, so the query and the
 * answer cannot disagree about what counts as related.
 */
export interface RelatedCandidate extends ArticleSummaryRow {
  /** The fingerprints are the same: the same error, verbatim. */
  fingerprint_match: boolean;
  /** How alike the two error fragments are. */
  fragment_similarity: number;
  /** How alike the two titles are. */
  title_similarity: number;
  /** How many developers confirmed the fix, and how many were asked. */
  worked_count: number;
  total_count: number;
}
