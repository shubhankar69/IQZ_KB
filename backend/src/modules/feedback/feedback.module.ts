import { Module } from '@nestjs/common';
import { VerificationService } from './verification.service';
import { CommentService } from './comment.service';
import { BookmarkService } from './bookmark.service';
import { ClickTrackingService } from './click-tracking.service';
import { VerificationRepository } from './verification.repository';
import { CommentRepository } from './comment.repository';
import { BookmarkRepository } from './bookmark.repository';
import { FeedbackController } from './feedback.controller';
import { ArticleRepositoryModule } from '../articles/article-repository.module';
import { SearchModule } from '../search/search.module';

/**
 * Feedback on an article.
 *
 * Four aggregates, four services: verifications, comments, bookmarks and
 * click tracking. Each is a different thing with a different lifecycle,
 * and each is written to a different table with a different policy.
 *
 * Each service has a repository behind it. The services own the policy
 * (an article is addressed by its slug, and turning that into an id is
 * the service's business), and the repositories own the rows.
 *
 * The click tracker reaches into the search module's repository, because
 * the impressions it updates are the search's impressions: a click is
 * recorded against the search that produced it.
 */
@Module({
  imports: [ArticleRepositoryModule, SearchModule],
  providers: [
    VerificationService,
    CommentService,
    BookmarkService,
    ClickTrackingService,
    VerificationRepository,
    CommentRepository,
    BookmarkRepository,
  ],
  controllers: [FeedbackController],
  exports: [VerificationRepository],
})
export class FeedbackModule {}
