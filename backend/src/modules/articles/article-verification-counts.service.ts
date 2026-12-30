import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { NO_VERIFICATIONS, type VerificationCounts } from './article.types';
import { VerificationRepository } from '../feedback/verification.repository';

/**
 * How many developers confirmed each of a set of articles.
 *
 * This is the number that separates a proven fix from a plausible one, so
 * it is read on every article list and every article page. Reading it per
 * article meant one query per article; it is read for the whole page in
 * one query instead.
 *
 * It lives apart from the feedback service because *writing* a
 * verification and *summing* them are different jobs, and only the first
 * is about a single developer's opinion. The verifications themselves are
 * the feedback module's table, so the count is read through its
 * repository.
 */
@Injectable()
export class ArticleVerificationCountsService {
  constructor(private readonly verifications: VerificationRepository) {}

  async forArticles(
    user: AuthenticatedUser,
    articleIds: string[],
  ): Promise<Map<string, VerificationCounts>> {
    const counts = new Map<string, VerificationCounts>();
    if (articleIds.length === 0) return counts;

    // Every article gets an entry, even one nobody has verified: an
    // article with no verifications is *unverified*, which is a different
    // thing from an article that does not exist.
    for (const id of articleIds) {
      counts.set(id, { ...NO_VERIFICATIONS });
    }

    const rows = await this.verifications.countsForArticles(user, articleIds);

    for (const row of rows) {
      const entry = counts.get(row.article_id);
      if (!entry) continue;
      entry.total += 1;
      if (row.outcome === 'worked') entry.worked += 1;
    }

    return counts;
  }

  async forArticle(
    user: AuthenticatedUser,
    articleId: string,
  ): Promise<VerificationCounts> {
    const counts = await this.forArticles(user, [articleId]);
    return counts.get(articleId) ?? { ...NO_VERIFICATIONS };
  }
}
