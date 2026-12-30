import {
  Global,
  Inject,
  Injectable,
  Module,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PinoLogger } from 'nestjs-pino';
import { MetricsModule } from '../common/metrics/metrics.module';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/configuration';
import { AuditService } from './audit.service';
import { AuditRetentionService } from './audit-retention.service';
import { createApplicationClient, createIdentityClient } from './prisma';
import { IDENTITY_DB } from './tokens';

/**
 * The Prisma client is provided under the `PrismaClient` class token.
 * Repositories declare `constructor(private readonly db: PrismaClient)`,
 * and Nest resolves the injection against that token.
 */
@Injectable()
class DatabaseLifecycle implements OnModuleInit, OnModuleDestroy {
  constructor(private readonly db: PrismaClient) {}

  async onModuleInit(): Promise<void> {
    try {
      // Fail fast at startup rather than on the first request.
      await this.db.users.findFirst({
        where: { deleted_at: null },
        select: { id: true },
      });
    } catch (error) {
      throw new Error(
        'Could not reach the database. Check DATABASE_URL and make sure migrations have been run ' +
          '(`npm run db:migrate`). Original error: ' +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}

/**
 * The privileged identity connection. See `IDENTITY_DB` for why it exists.
 */
@Injectable()
class IdentityDatabaseLifecycle implements OnModuleDestroy {
  constructor(@Inject(IDENTITY_DB) private readonly db: PrismaClient) {}

  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}

@Global()
@Module({
  imports: [
    /**
     * The counters.
     *
     * The audit service counts the rows it failed to write, so a
     * deployment can watch the evidence going missing. The counters are
     * in their own module because the observability module needs the
     * database, and the database cannot depend on the observability
     * module without a cycle.
     */
    MetricsModule,
  ],
  providers: [
    {
      provide: PrismaClient,
      inject: [APP_CONFIG, PinoLogger],
      useFactory: (config: AppConfig, logger: PinoLogger) =>
        createApplicationClient(config, logger).client,
    },
    {
      provide: IDENTITY_DB,
      inject: [APP_CONFIG, PinoLogger],
      useFactory: (config: AppConfig, logger: PinoLogger) =>
        createIdentityClient(config, logger).client,
    },
    DatabaseLifecycle,
    IdentityDatabaseLifecycle,
    AuditService,
    AuditRetentionService,
  ],
  exports: [PrismaClient, IDENTITY_DB, AuditService],
})
export class DbModule {}
