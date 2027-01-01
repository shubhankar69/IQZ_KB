import { Module } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { AnalyticsRepository } from './analytics.repository';
import { DashboardService } from './dashboard.service';
import { DashboardRepository } from './dashboard.repository';
import { AnalyticsController, MySearchesController } from './analytics.controller';

@Module({
  providers: [AnalyticsService, AnalyticsRepository, DashboardService, DashboardRepository],
  controllers: [AnalyticsController, MySearchesController],
})
export class AnalyticsModule {}
