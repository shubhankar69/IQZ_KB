import { Global, Module } from '@nestjs/common';
import { loadConfig, type AppConfig } from './configuration';

export const APP_CONFIG = 'APP_CONFIG';

/**
 * Configuration is loaded and validated once, at startup. The application
 * fails fast with a readable message rather than throwing on the first
 * request that happens to touch a missing variable.
 */
@Global()
@Module({
  providers: [
    {
      provide: APP_CONFIG,
      useFactory: (): AppConfig => loadConfig(),
    },
  ],
  exports: [APP_CONFIG],
})
export class AppConfigModule {}
