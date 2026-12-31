import { Module } from '@nestjs/common';
import { ArticlesService } from './articles.service';
import { ArticlesController } from './articles.controller';
import { ArticleRepositoryModule } from './article-repository.module';
import { ArticleCodeBlocksService } from './article-code-blocks.service';
import { ArticleRevisionsService } from './article-revisions.service';
import { ArticleSlugService } from './article-slug.service';
import { ArticleVerificationCountsService } from './article-verification-counts.service';
import { ArticleCodeBlockRepository } from './article-code-block.repository';
import { ArticleRevisionRepository } from './article-revision.repository';
import { ArticleViewRepository } from './article-view.repository';
import { ArticleShareLinkRepository } from './article-share-link.repository';
import { TagsModule } from '../tags/tags.module';
import { ClientsModule } from '../clients/clients.module';
import { FeedbackModule } from '../feedback/feedback.module';
import { AttachmentsModule } from '../attachments/attachments.module';

/**
 * The articles.
 *
 * The module wires one service per concern together: the repository owns
 * the rows, the code-block service the blocks, the revision service the
 * history, the slug service the address, the count service the success
 * rate, and `ArticlesService` orchestrates them.
 *
 * The clients are here because an article is attributed to a client and a
 * project, and the rule about that attribution needs to know which
 * clients the author may write into.
 */
@Module({
  imports: [
    TagsModule,
    AttachmentsModule,
    ArticleRepositoryModule,
    FeedbackModule,
    ClientsModule,
  ],
  providers: [
    ArticlesService,
    ArticleCodeBlocksService,
    ArticleRevisionsService,
    ArticleSlugService,
    ArticleVerificationCountsService,
    ArticleCodeBlockRepository,
    ArticleRevisionRepository,
    ArticleViewRepository,
    ArticleShareLinkRepository,
  ],
  controllers: [ArticlesController],
  exports: [ArticleVerificationCountsService],
})
export class ArticlesModule {}
