import {
  Global,
  Inject,
  Injectable,
  Module,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { PinoLogger } from 'nestjs-pino';
import { describeDatabaseError } from '../common/logging/sanitize';
import { MetricsModule } from '../common/metrics/metrics.module';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/configuration';
import { createDatabase } from './database';
import { AuditService } from './audit.service';
import { AuditRetentionService } from './audit-retention.service';
import type { Database } from './types';
import { IDENTITY_DB } from './tokens';

/**
 * The Kysely instance is provided under the `Kysely` class token. Services
 * declare `constructor(private readonly db: Kysely<Database>)`, and because
 * TypeScript erases the generic parameter in the emitted design metadata,
 * Nest resolves the injection against the `Kysely` token.
 */
@Injectable()
class DatabaseLifecycle implements OnModuleInit, OnModuleDestroy {
  constructor(private readonly db: Kysely<Database>) {}

  async onModuleInit(): Promise<void> {
    try {
      // Fail fast at startup rather than on the first request.
      await this.db.selectFrom('users')
        .where('users.deleted_at', 'is', null)
        .select('id')
        .limit(1)
        .execute();
    } catch (error) {
      throw new Error(
        'Could not reach the database. Check DATABASE_URL and make sure migrations have been run ' +
          '(`npm run db:migrate`). Original error: ' +
          (error instanceof Error ? error.message : String(error)),
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.db.destroy();
  }
}

/**
 * The privileged identity connection. See `IDENTITY_DB` for why it exists.
 */
@Injectable()
class IdentityDatabaseLifecycle implements OnModuleDestroy {
  constructor(@Inject(IDENTITY_DB) private readonly db: Kysely<Database>) {}

  async onModuleDestroy(): Promise<void> {
    await this.db.destroy();
  }
}

function createIdentityDatabase(config: AppConfig, logger: PinoLogger): Kysely<Database> {
  const pool = new Pool({
    connectionString: config.identityDatabaseUrl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

  pool.on('error', (error) => {
    logger.error({
      event: 'db.pool_error',
      outcome: 'error',
      pool: 'identity',
      ...describeDatabaseError(error),
    });
  });

  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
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
      provide: Kysely,
      inject: [APP_CONFIG, PinoLogger],
      useFactory: (config: AppConfig, logger: PinoLogger) => createDatabase(config, logger),
    },
    {
      provide: IDENTITY_DB,
      inject: [APP_CONFIG, PinoLogger],
      useFactory: (config: AppConfig, logger: PinoLogger) =>
        createIdentityDatabase(config, logger),
    },
    DatabaseLifecycle,
    IdentityDatabaseLifecycle,
    AuditService,
    AuditRetentionService,
  ],
  exports: [Kysely, IDENTITY_DB, AuditService],
})
export class DbModule {}
