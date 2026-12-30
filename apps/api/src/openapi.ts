import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import type { INestApplication } from '@nestjs/common';
import type { AppConfig } from './config/configuration';

/**
 * The OpenAPI document.
 *
 * The document is built here rather than in `main.ts` so that the server
 * and the generator (`generate-openapi.ts`) describe the API identically.
 * A specification that is written by hand and a specification that is
 * written by the server are two documents, and they drift.
 */

/**
 * The version of the API.
 *
 * It is read from the package rather than written here, because the
 * package version is where the project keeps its version and a second
 * copy of it in the source is a second thing to remember to update.
 */
function apiVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(join(__dirname, '..', 'package.json'), 'utf8'),
    ) as { version?: unknown };

    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * The descriptions of the tags.
 *
 * They are written here rather than on the controllers so that the
 * order the tags appear in, and what they say, are one thing. The
 * controllers carry the tag names; the descriptions of what those names
 * cover are here.
 */
const TAGS: Array<{ name: string; description: string }> = [
  {
    name: 'articles',
    description:
      'The articles: the knowledge base itself. Every article is scoped to ' +
      'a client or a project and carries a data classification.',
  },
  {
    name: 'search',
    description:
      'Search. It is the primary interface: it reads the whole corpus, ' +
      'ranks it and answers with the facets that let a reader narrow it.',
  },
  {
    name: 'tags',
    description:
      'The taxonomy: the curated tags, the free-form ones, and the pairs ' +
      'of them that resemble each other.',
  },
  {
    name: 'clients',
    description:
      'The clients: who the knowledge base is about. A client is the join ' +
      'between an identity provider group and the material.',
  },
  {
    name: 'projects',
    description:
      'The projects: the work inside a client. A project belongs to exactly ' +
      'one client.',
  },
  {
    name: 'attachments',
    description:
      'The files attached to articles. The bytes never travel through this ' +
      'API: the browser puts them into storage itself.',
  },
  {
    name: 'feedback',
    description:
      'What the readers say about a fix: their verdict, their notes, their ' +
      'bookmarks.',
  },
  {
    name: 'browse',
    description:
      'The shape of the knowledge base, and the articles within it, without ' +
      'the cost of reading every article.',
  },
  {
    name: 'analytics',
    description:
      'What the knowledge base is missing, and what the signed-in user has ' +
      'been looking for.',
  },
  {
    name: 'admin',
    description:
      'The admin console: the people, their access, and the record of ' +
      'what everybody did.',
  },
  {
    name: 'auth',
    description:
      'The session. The application routes are authenticated with a bearer ' +
      'token; these routes are authenticated with the session cookie, and ' +
      'they are the only ones that talk to the identity provider.',
  },
  {
    name: 'health',
    description:
      'Liveness and readiness. Both are public and both are called by the ' +
      'deployment rather than by a caller.',
  },
  {
    name: 'metrics',
    description:
      'The counters, in the Prometheus text format. The route is behind ' +
      'the admin role.',
  },
];

/**
 * Build the OpenAPI document for the application.
 *
 * The servers are environment-aware: the application\'s own origin is
 * always one of them, because that is where the SPA calls the API from,
 * and the service\'s own address is one of them everywhere except in
 * production, where the service is not reached directly.
 */
export function buildOpenApiDocument(
  app: INestApplication,
  config: AppConfig,
): OpenAPIObject {
  const builder = new DocumentBuilder()
    .setTitle('IQZ KB API')
    .setDescription(
      'Internal developer knowledge base. Search is the primary interface; ' +
        'every article is scoped to a client or project and carries a data ' +
        'classification.\n\n' +
        '**Authentication.** Every route except the session routes and the ' +
        'health routes is authenticated with a bearer token: send ' +
        '`Authorization: Bearer <token>` with the access token the ' +
        'identity provider issued. The roles `admin`, `editor`, `developer` ' +
        'and `viewer` decide what a caller may do, and the role is ' +
        're-asserted on every request rather than read out of the token.\n\n' +
        '**Errors.** Every failure answers with the same body: the status, ' +
        'the message, and the short form of the status. A request that ' +
        'failed validation answers with one message per failed rule, in an ' +
        'array.\n\n' +
        '**Limits.** Every request is counted against the allowance of the ' +
        'route it used and against the caller\'s overall allowance. A ' +
        'refusal is a 429 with a `Retry-After` header.',
    )
    .setVersion(apiVersion())
    .addServer(
      `${config.appPublicUrl}/api`,
      'Through the application, which is where the browser reaches the API.',
    )
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description:
          'The access token issued by the identity provider. It is sent as ' +
          '`Authorization: Bearer <token>`. The token is read out of the ' +
          'token itself, but the role and the client access are resolved ' +
          'from the database on every request, so a change to either takes ' +
          'effect at once.',
      },
      'bearer',
    )
    .addCookieAuth(
      config.session.cookieName,
      {
        type: 'apiKey',
        in: 'cookie',
        description:
          'The session cookie, which carries the refresh token. It is ' +
          'HttpOnly and is scoped to the session routes. The refresh and ' +
          'the sign-out are the only routes that read it.',
      },
      'session',
    );

  for (const tag of TAGS) {
    builder.addTag(tag.name, tag.description);
  }

  /**
   * The service's own address.
   *
   * In production the service is not reached directly: the application
   * reaches it through the proxy, and naming an address nobody can get to
   * would be a server that a client tries and fails against.
   */
  if (config.nodeEnv !== 'production') {
    builder.addServer(
      `http://localhost:${config.port}/api`,
      'This service, directly.',
    );
  }

  return SwaggerModule.createDocument(app, builder.build());
}
