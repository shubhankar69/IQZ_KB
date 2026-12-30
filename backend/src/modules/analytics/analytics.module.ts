import { Module } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { AnalyticsRepository } from './analytics.repository';
import { AnalyticsController, MySearchesController } from './analytics.controller';

@Module({
  providers: [AnalyticsService, AnalyticsRepository],
  controllers: [AnalyticsController, MySearchesController],
})
export class AnalyticsModule {}
