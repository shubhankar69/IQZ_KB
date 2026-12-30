import { Module } from '@nestjs/common';
import { MetricsModule } from '../../common/metrics/metrics.module';
import { HealthController } from './health.controller';
import { MetricsController } from './metrics.controller';

/**
 * What the service says about itself.
 *
 * Three things, and they are three different questions. The liveness
 * question is "is this process running", and it answers yes without
 * touching anything. The readiness question is "can this process serve",
 * and it asks the database. The metrics question is "what has this
 * process been doing", and it answers in the format a collector reads.
 *
 * The counters live in their own module, because the audit service
 * counts the rows it failed to write and the database layer cannot
 * depend on this one: this module needs the database for the readiness
 * check.
 */
@Module({
  imports: [MetricsModule],
  controllers: [HealthController, MetricsController],
})
export class ObservabilityModule {}
