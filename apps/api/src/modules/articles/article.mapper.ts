import {
  masksBody,
  masksExcerpt,
  type Article,
  type ArticleSummary,
  type RelatedArticle,
  type Tag,
} from '@iqz-kb/shared';
import type { ArticleSelect } from '../../db/types';
import type {
  ArticleParts,
  ArticleSummaryRow,
  RelatedCandidate,
  VerificationCounts,
} from './article.types';
import type { RelatedVerdict } from './article-related';

/**
 * Turning rows into the shapes the API returns.
 *
 * The mapping lives here rather than in the service that loads the rows,
 * because the same mapping is needed in more than one place: the article
 * read, the article list, the duplicate check and the search results all
 * produce an `ArticleSummary`, and four copies of a summary builder is
 * four places for the shape to drift.
 *
 * These functions are pure. They take a row and the parts around it, and
 * return the DTO. Nothing here touches the database.
 */

/**
 * The summary of an article: enough to render it in a result list.
 *
 * The excerpt is withheld when the classification masks it. A summary is
 * the shape that leaks: it is what a result list, a browse row and a
 * duplicate check all print, so the masking happens here, in the one
 * place every summary is built, rather than in each of those callers.
 */
export function toArticleSummary(
  row: ArticleSummaryRow,
  tags: Tag[],
  counts: VerificationCounts,
  author?: { id: string; name?: string },
): ArticleSummary {
  const excerptRestricted = masksExcerpt(row.classification);

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    symptom: excerptRestricted ? '' : row.symptom,
    classification: row.classification,
    status: row.status,
    clientId: row.client_id,
    projectId: row.project_id,
    tags,
    versionScope: row.version_scope,
    workedCount: counts.worked,
    totalCount: counts.total,
    publishedAt: row.published_at ? row.published_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
    authorId: author?.id,
    authorName: author?.name,
    excerptRestricted,
  };
}

/**
 * An article listed under another one.
 *
 * A summary, so it is rendered like any other article row, plus the two
 * things that make it worth listing: why it is there, and how close a
 * match it is.
 */
export function toRelatedArticle(
  row: RelatedCandidate,
  tags: Tag[],
  verdict: RelatedVerdict,
): RelatedArticle {
  return {
    ...toArticleSummary(row, tags, {
      worked: row.worked_count,
      total: row.total_count,
    }),
    reason: verdict.reason,
    score: verdict.score,
  };
}

/**
 * The full article.
 *
 * A `secret` article is masked unless the caller explicitly reveals it.
 * Masking is part of the shape rather than something the caller applies
 * afterwards, because forgetting to mask is the failure that matters.
 */
export function toArticle(row: ArticleSelect, parts: ArticleParts): Article {
  const masked = masksBody(row.classification) && !parts.reveal;

  const article: Article = {
    ...toArticleSummary(row, parts.tags, parts.counts, {
      id: row.created_by,
      name: parts.authorName,
    }),
    /**
     * The article page is a deliberate read of the whole article, so the
     * excerpt is shown even where a list would redact it. The redaction
     * is a property of the list, not of the article. The reader got here
     * by opening it.
     *
     * The one exception is a masked body. The scanner reads the symptom,
     * so a credential pasted into it is what makes the article `secret`,
     * and a mask that left the symptom readable would withhold every
     * other field and hand over the one the classification was raised
     * for.
     */
    symptom: masked ? '' : row.symptom,
    excerptRestricted: false,
    errorSignature: masked ? '' : row.error_signature,
    errorFingerprint: row.error_fingerprint,
    rootCause: masked ? '' : row.root_cause,
    solutionMd: masked ? '' : row.solution_md,
    authorId: row.created_by,
    duplicateOfId: row.duplicate_of_id,
    supersededById: row.superseded_by_id,
    createdAt: row.created_at.toISOString(),
    viewCount: row.view_count,
    /**
     * The code blocks are extracted from the fix, so they are part of the
     * body. Returning them while the fix itself is blank would hand over
     * the very text the masking is there to withhold: the code blocks are
     * often the most revealing part of an article about a broken build.
     */
    codeBlocks: masked ? [] : parts.codeBlocks,
    attachments: parts.attachments,
  };

  if (masked) {
    article.contentRestricted = true;
  }

  return article;
}
