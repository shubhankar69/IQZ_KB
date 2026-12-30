import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticleResolverService } from '../articles/article-resolver.service';
import { SearchAnalyticsRepository } from '../search/search-analytics.repository';

/**
 * Click tracking.
 *
 * Records that a developer opened an article from a search result. The
 * click is attached to the most recent search the user ran, which is what
 * makes it a signal about *that search* rather than about the article in
 * general, and it feeds the popularity term in the ranking.
 *
 * The impressions belong to the search analytics tables, so the
 * repository that owns them lives in the search module. This service is
 * the policy: which search a click belongs to.
 */
@Injectable()
export class ClickTrackingService {
  constructor(
    private readonly articles: ArticleResolverService,
    private readonly analytics: SearchAnalyticsRepository,
  ) {}

  async recordClick(user: AuthenticatedUser, idOrSlug: string): Promise<void> {
    const articleId = await this.articles.resolveId(user, idOrSlug);

    const queryId = await this.analytics.latestQueryId(user);
    if (!queryId) return;

    await this.analytics.markClicked(user, queryId, articleId);
  }
}
