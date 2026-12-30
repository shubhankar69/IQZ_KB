import { Module } from '@nestjs/common';
import { ArticleRepository } from './article.repository';
import { ArticleResolverService } from './article-resolver.service';

/**
 * The article repository and the resolver built on it.
 *
 * Both are shared by the articles module and the attachments module (each
 * needs to look an article up), and the attachments module is already
 * imported by the articles module. Giving them their own module is what
 * keeps that from becoming a cycle.
 */
@Module({
  providers: [ArticleRepository, ArticleResolverService],
  exports: [ArticleRepository, ArticleResolverService],
})
export class ArticleRepositoryModule {}
