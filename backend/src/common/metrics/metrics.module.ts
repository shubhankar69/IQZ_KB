import { Global, Module } from '@nestjs/common';
import { MetricsService } from './metrics.service';

/**
 * The counters.
 *
 * The module is global because the counters are counted wherever the
 * work happens: in the request that was answered, in the security event
 * that was recorded, in the audit row that was written. None of those
 * knows anything about this module.
 *
 * It is its own module, rather than part of the observability module,
 * because the counters are needed by the database layer as well: the
 * audit service counts the rows it failed to write, and the
 * observability module needs the database for the readiness check. One
 * module cannot depend on the other without a cycle.
 */
@Global()
@Module({
  providers: [MetricsService],
  exports: [MetricsService],
})
export class MetricsModule {}
