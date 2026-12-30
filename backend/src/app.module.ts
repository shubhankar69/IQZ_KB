import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppConfigModule } from './config/config.module';
import { throttleOptions } from './common/throttle';
import { DbModule } from './db/db.module';
import { MetricsModule } from './common/metrics/metrics.module';
import { APP_LOGGER_MODULE } from './logger/logger.module';
import { SecurityAuditModule } from './common/security-audit.module';
import { ObservabilityModule } from './modules/observability/observability.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { AuthModule } from './modules/auth/auth.module';
import { ClientsModule } from './modules/clients/clients.module';
import { TagsModule } from './modules/tags/tags.module';
import { ArticlesModule } from './modules/articles/articles.module';
import { SearchModule } from './modules/search/search.module';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { FeedbackModule } from './modules/feedback/feedback.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AdminModule } from './modules/admin/admin.module';
import { BrowseModule } from './modules/browse/browse.module';

@Module({
  imports: [
    AppConfigModule,
    /**
     * The logger comes before the database, because the database
     * reports its failures to it and a module that reports to a module
     * that is not there yet is a module that does not start.
     */
    APP_LOGGER_MODULE,
    /**
     * The counters come before the database, because the audit service
     * counts the rows it failed to write.
     */
    MetricsModule,
    DbModule,
    /**
     * The security events write to the audit log, so they need the
     * audit log and the logger.
     */
    SecurityAuditModule,
    ObservabilityModule,
    /**
     * The throttler is global, so the module that provides its options is
     * imported once here and the guard in `auth.module.ts` picks them up
     * wherever it is registered.
     */
    ThrottlerModule.forRoot(throttleOptions),
    AuthModule,
    ClientsModule,
    TagsModule,
    ArticlesModule,
    SearchModule,
    AttachmentsModule,
    FeedbackModule,
    AnalyticsModule,
    AdminModule,
    BrowseModule,
  ],
  providers: [
    /**
     * The filter that catches everything.
     *
     * It replaces the framework's rather than sitting in front of it,
     * because the framework's writes the error object itself and says
     * nothing about which request failed.
     */
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
