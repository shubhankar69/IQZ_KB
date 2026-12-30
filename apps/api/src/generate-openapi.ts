import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { loadEnvFile } from './config/env';
import { AppModule } from './app.module';
import { APP_CONFIG } from './config/config.module';
import { buildOpenApiDocument } from './openapi';
import type { AppConfig } from './config/configuration';

/**
 * Write the OpenAPI specification to a file.
 *
 * The specification is generated rather than written by hand, so that it
 * cannot drift from the API it describes. The generator builds the same
 * document the server serves at `/api/docs`, which is why the document
 * and the routes cannot disagree about what a route is called.
 *
 * The application is built and closed rather than started: the routes are
 * registered by the framework, but nothing is served and no port is
 * taken. The database has to be reachable, because the application
 * checks that it is when it starts, and a document generated against an
 * application that did not start is not worth having.
 *
 *     npm run openapi --workspace @iqz-kb/api
 */

/**
 * Where the specification is written.
 *
 * It sits beside the other documents in the repository, so that the
 * specification and the architecture notes are read together.
 */
const OUTPUT = join(__dirname, '..', '..', '..', 'docs', 'openapi.json');

async function generate(): Promise<void> {
  loadEnvFile();

  const app = await NestFactory.create(AppModule, { logger: false });
  const config = app.get<AppConfig>(APP_CONFIG);

  try {
    const document = buildOpenApiDocument(app, config);

    mkdirSync(dirname(OUTPUT), { recursive: true });
    writeFileSync(OUTPUT, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

    const paths = Object.keys(document.paths ?? {});
    const operations = paths.reduce(
      (count, path) =>
        count +
        Object.keys((document.paths as Record<string, object>)[path] ?? {}).filter((method) =>
          ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method),
        ).length,
      0,
    );

    process.stdout.write(
      `OpenAPI ${document.openapi} written to ${OUTPUT}\n` +
        `${paths.length} paths, ${operations} operations, ` +
        `${Object.keys(document.components?.schemas ?? {}).length} schemas\n`,
    );
  } finally {
    await app.close();
  }
}

void generate().catch((error: unknown) => {
  process.stderr.write(
    `The specification could not be generated: ${
      error instanceof Error ? error.message : String(error)
    }\n`,
  );
  process.exitCode = 1;
});
