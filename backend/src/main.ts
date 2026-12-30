import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { Logger as PinoNestLogger, PinoLogger } from 'nestjs-pino';
import helmet from 'helmet';
import { json, type NextFunction, type Request, type Response } from 'express';
import { loadEnvFile } from './config/env';
import { AppModule } from './app.module';
import { APP_CONFIG } from './config/config.module';
import { SingleQueryParamPipe } from './common/pipes/single-query-param.pipe';
import { requestContextMiddleware } from './common/logging/request-context.middleware';
import { runWithShareToken, SHARE_TOKEN_HEADER } from './common/share-token';
import { describeError } from './common/logging/sanitize';
import { MetricsService } from './common/metrics/metrics.service';
import { buildOpenApiDocument } from './openapi';
import type { AppConfig } from './config/configuration';

// The environment must be loaded before the Nest container is created: the
// configuration factory reads it while the module graph is being resolved.
loadEnvFile();

async function bootstrap(): Promise<void> {
  /**
   * The framework's own logs are buffered.
   *
   * The logger is not in place until the container is built, and the
   * framework writes about the container being built. Buffering them
   * means they are written through the same logger as everything else
   * once it exists, rather than half of the startup being in one format
   * and the other half in another.
   */
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  const config = app.get<AppConfig>(APP_CONFIG);

  /**
   * The framework's own logging goes through the same log as everything
   * else.
   *
   * Without this, the lines the framework writes on its own, and the
   * lines every service that asks the framework for a logger writes,
   * go to the console in the framework's format while the rest of the
   * application writes JSON. A log with two formats in it is a log that
   * has to be read by eye.
   */
  app.useLogger(app.get(PinoNestLogger));

  /**
   * The request context, before anything else.
   *
   * It is registered on the adapter rather than as a module middleware
   * so that it is certain to run first: it gives the request its id,
   * and everything after it, including the framework's own logging and
   * the guards, can then refer to that id.
   *
   * The logger is resolved rather than fetched: it is a transient
   * provider, and a transient one cannot be fetched from the container
   * outside a request. Resolved outside a request it writes to the root
   * logger, which is what a request that has not started yet wants.
   */
  const logger = await app.resolve(PinoLogger);

  app.use(requestContextMiddleware(logger, app.get(MetricsService)));

  /**
   * The share link's token, if the request carried one.
   *
   * It is read here, at the edge, so that the hash is in the request's
   * context before anything can query. Every query the request makes
   * then goes through `withUser`, which sets the hash beside the
   * caller's id, and the policies decide what the token opens.
   *
   * A token that is not one this system made is ignored: the request
   * runs as it would have without it.
   */
  app.use((request: Request, _response: Response, next: NextFunction) => {
    const header = request.headers[SHARE_TOKEN_HEADER];
    const token = Array.isArray(header) ? header[0] : header;

    runWithShareToken(token, next);
  });

  /**
   * The body parser, and what answers when it refuses a body.
   *
   * The framework registers its own body parser during `init()`, which
   * happens after this line, and the framework's exception filter is
   * wired to the router rather than to the middleware stack. So a body
   * the parser could not read raised its error outside both of them and
   * was answered by Express's default handler: an HTML page, with a
   * stack trace and absolute file paths on it outside production, for a
   * request that had nothing wrong with it except its punctuation.
   *
   * The parser is registered here so that it runs before the handler
   * below it, and the handler answers a malformed body in the shape
   * every other error in this service is answered in. The framework's
   * own parser skips a body that has already been read.
   */
  app.use(json({ limit: '100kb' }));

  app.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (!error) {
      next();
      return;
    }

    logger.warn({
      event: 'http.body_rejected',
      outcome: 'rejected',
      ...describeError(error),
    });

    response.status(400).json({
      statusCode: 400,
      message: 'The request body could not be read.',
      error: 'Bad Request',
    });
  });

  /**
   * Swagger's own routes sit outside the global auth guard, so mounting it
   * publishes the whole API surface to anyone who can reach the service. It
   * is a development and test convenience only.
   */
  const docsEnabled = config.nodeEnv !== 'production';

  app.use(
    helmet({
      contentSecurityPolicy: {
        /**
         * Helmet's defaults are dropped so that every directive is stated
         * here. The two policies differ only in what the Swagger UI needs.
         */
        useDefaults: false,
        directives: docsEnabled
          ? {
              /**
               * Swagger UI is the only HTML this service ever renders. Its
               * page carries inline `<style>` blocks and style attributes,
               * and its favicon is served from this origin, so styles and
               * images are relaxed; its scripts are all served as files
               * from `/api/docs`, so `script-src` stays at `'self'`.
               */
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:'],
              fontSrc: ["'self'", 'data:'],
              connectSrc: ["'self'"],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
              frameAncestors: ["'self'"],
            }
          : {
              /**
               * In production this service returns JSON only, so nothing it
               * sends can load a script, a style, an image or a frame. The
               * policy denies everything rather than enumerating what to
               * allow, which also means the SPA's own policy (W3) is what
               * governs the browser, not this header.
               */
              defaultSrc: ["'none'"],
              baseUri: ["'none'"],
              formAction: ["'none'"],
              frameAncestors: ["'none'"],
              upgradeInsecureRequests: [],
            },
      },
    }),
  );

  /**
   * The application routes are authenticated with a bearer token, but the
   * session routes are authenticated with the session cookie, so
   * credentials have to be allowed cross-origin for them to work at all
   * when the SPA and this service are on different origins. The origin
   * is the app and nothing else, so a wildcard is never in play here.
   *
   * The Vite dev server proxies `/api` to this service, which makes the
   * browser treat it as same-origin anyway.
   */
  app.enableCors({
    origin: config.appPublicUrl,
    credentials: true,
  });

  app.useGlobalPipes(
    /**
     * The query string is checked for repeated parameters before anything
     * else, so a URL with `?tags=a&tags=b` is refused as a bad request
     * rather than reaching a handler that expects a string and throwing.
     */
    new SingleQueryParamPipe(),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      /**
       * Lead with the message that names the actual problem.
       *
       * A `null` sent for a field that does not accept one is rejected by
       * every validator on that field, so the default message list opens
       * with "must be a string" and "must be shorter than or equal to 500
       * characters", neither of which is what went wrong. The
       * `optionalNotNull` message says it in one line, so it goes first.
       */
      exceptionFactory: (errors) => {
        const ordered = errors.map((error) => {
          const constraints = Object.values(error.constraints ?? {});
          const named = constraints.filter((message) =>
            message.includes('must not be null'),
          );
          const rest = constraints.filter(
            (message) => !message.includes('must not be null'),
          );
          // The same message can arrive under two constraint keys, so
          // dedupe on the text rather than the key.
          const unique = [...new Set([...named, ...rest])];
          return unique;
        });
        return new BadRequestException(ordered.flat());
      },
    }),
  );

  /**
   * Every route lives under `/api`, which is what the SPA calls and what
   * the Vite dev proxy forwards.
   */
  app.setGlobalPrefix('api');

  if (docsEnabled) {
    const document = buildOpenApiDocument(app, config);

    SwaggerModule.setup('api/docs', app, document, {
      useGlobalPrefix: false,
      customSiteTitle: 'IQZ KB API',
      swaggerOptions: {
        /**
         * The authorization is kept between page loads, so a reader who
         * has pasted a token does not have to paste it again.
         */
        persistAuthorization: true,
        /**
         * The time a call took is on the answer, which is the first thing
         * anybody looks at when a route is behaving oddly.
         */
        displayRequestDuration: true,
        /**
         * The operations are listed but collapsed. There are seventy-odd
         * of them, so expanding all of them at once makes the page
         * unusable, and hiding them behind their tags makes the page
         * useless: the reader has to open a section to find out whether
         * the route they want is in it.
         */
        docExpansion: 'list',
        /**
         * The filter box, which is how a reader finds one route among
         * sixty.
         */
        filter: true,
        tryItOutEnabled: true,
      },
    });
  }

  await app.listen(config.port);

  logger.info({
    event: 'service.started',
    outcome: 'success',
    port: config.port,
    environment: config.nodeEnv,
  });

  if (docsEnabled) {
    logger.info({
      event: 'api.docs_enabled',
      outcome: 'success',
      url: `http://localhost:${config.port}/api/docs`,
    });
  }
}

void bootstrap();
