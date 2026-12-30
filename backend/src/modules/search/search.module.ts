import { Module } from '@nestjs/common';
import { SearchService } from './search.service';
import { SearchLoggerService } from './search-logger.service';
import { SearchAnalyticsRepository } from './search-analytics.repository';
import { SearchRetentionService } from './search-retention.service';
import { SearchController } from './search.controller';
import { TagsModule } from '../tags/tags.module';

@Module({
  imports: [TagsModule],
  providers: [
    SearchService,
    SearchLoggerService,
    SearchAnalyticsRepository,
    SearchRetentionService,
  ],
  controllers: [SearchController],
  exports: [SearchAnalyticsRepository],
})
export class SearchModule {}
