import { Global, Module } from '@nestjs/common';
import { DbModule } from '../db/db.module';
import { MetricsModule } from './metrics/metrics.module';
import { SecurityAuditLoggerService } from './security-audit-logger.service';

/**
 * The security events.
 *
 * The module is global because the events are written from places that
 * know nothing about it: a guard that refuses a request, a controller
 * that ends a session, a service that reads the audit log. They all
 * write the same events, so they all write them the same way.
 */
@Global()
@Module({
  imports: [
    DbModule,
    /**
     * The counters.
     *
     * A security event is counted as well as written, so that a
     * deployment watching for refusals can watch a number rather than
     * read a log.
     */
    MetricsModule,
  ],
  providers: [SecurityAuditLoggerService],
  exports: [SecurityAuditLoggerService],
})
export class SecurityAuditModule {}
