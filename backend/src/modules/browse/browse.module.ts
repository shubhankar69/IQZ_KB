import { Module } from '@nestjs/common';
import { BrowseService } from './browse.service';
import { BrowseController } from './browse.controller';
import { BrowseRepository } from './browse.repository';
import { TagsModule } from '../tags/tags.module';
import { ArticlesModule } from '../articles/articles.module';

/**
 * The browse view.
 *
 * It reads the clients, the projects and the articles, so it needs the
 * taxonomy for an article's tags and the articles module for the count of
 * the developers who confirmed it.
 */
@Module({
  imports: [TagsModule, ArticlesModule],
  providers: [BrowseService, BrowseRepository],
  controllers: [BrowseController],
  exports: [BrowseService],
})
export class BrowseModule {}
