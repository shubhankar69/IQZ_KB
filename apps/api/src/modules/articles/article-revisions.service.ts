import { Injectable } from '@nestjs/common';
import type { ArticleRevision } from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticleRepository } from './article.repository';
import { ArticleRevisionRepository } from './article-revision.repository';

/**
 * The revision history of an article.
 *
 * Every write snapshots the row, so this is what an editor sees when they
 * ask "what did this say last month?". The snapshot body is not returned:
 * only the change summary, who made it and when.
 *
 * It follows the same rule as the article itself: history is visible to
 * anyone who can read the article, because a hidden revision list is worse
 * than none.
 */
@Injectable()
export class ArticleRevisionsService {
  constructor(
    private readonly articles: ArticleRepository,
    private readonly revisions: ArticleRevisionRepository,
  ) {}

  async list(user: AuthenticatedUser, articleId: string): Promise<ArticleRevision[]> {
    const rows = await this.revisions.list(user, articleId);

    return rows.map((row) => ({
      revision: row.revision,
      editSummary: row.edit_summary,
      editedByName: row.edited_by_name ?? 'Unknown',
      createdAt: row.created_at.toISOString(),
    }));
  }

  /**
   * Record the state of an article as its next revision.
   */
  async snapshot(
    user: AuthenticatedUser,
    articleId: string,
    summary: string,
  ): Promise<void> {
    const row = await this.articles.findById(user, articleId);
    if (!row) return;

    // The search vectors are derived from the columns already in the
    // snapshot, so they are left out. Storing them would double the size
    // of the history for no benefit.
    const { prose_tsv: _prose, code_tsv: _code, ...snapshot } = row as Record<
      string,
      unknown
    >;

    await this.revisions.create(user, articleId, snapshot, summary);
  }
}
