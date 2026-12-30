/* eslint-disable no-console */
/**
 * Seed data.
 *
 * Creates two clients, a few projects, the curated technology tags, and a
 * handful of articles that exercise the search paths: one with a stack trace
 * (fingerprint match), one general-knowledge article, and one with an
 * attached file.
 *
 * Run with: npm run db:seed
 */
const path = require('path');
const { createHash } = require('crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('seed.js');

const { Pool } = require('pg');

const pool = new Pool({
  connectionString:
    process.env.DATABASE_MIGRATION_URL ||
    'postgres://iqz_admin:iqz_admin_dev@localhost:5432/iqz_kb',
});

/** Mirrors the API's code-block parsing. */
function parseCodeBlocks(markdown) {
  const blocks = [];
  const pattern = /```([^\n`]*)\n([\s\S]*?)```/g;
  let match;

  while ((match = pattern.exec(markdown)) !== null) {
    const info = (match[1] || '').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    const content = (match[2] || '').replace(/\n$/, '');
    blocks.push({
      language: info || 'text',
      content,
      content_hash: createHash('sha256').update(content).digest('hex'),
    });
  }

  return blocks;
}

/** Mirrors the API's fingerprinting. */
function computeFingerprint(text) {
  const exceptionMatch = text.match(
    /\b((?:[A-Za-z_][\w$]*\.)*(?:[A-Z][\w$]*(?:Exception|Error|Fault))|[A-Z][\w$]*(?:Exception|Error|Fault))\b/,
  );
  if (!exceptionMatch) return null;

  const frames = [];
  for (const line of text.split(/\r?\n/)) {
    if (frames.length >= 3) break;
    const match = line.match(/^\s*at\s+([\w$.<>\[\]]+(?:\.[\w$<>[\]]+)*)\s*\(/);
    if (match?.[1]) frames.push(match[1].replace(/\(.*$/, '').trim());
  }

  const normalised = `${exceptionMatch[1]}|${frames.join('|')}`;
  return createHash('sha256').update(normalised).digest('hex');
}

const TECHNOLOGY_TAGS = [
  'spring-boot', 'spring', 'java', 'spring-data-jpa', 'hibernate', 'postgresql',
  'mysql', 'redis', 'kafka', 'docker', 'kubernetes', 'nginx', 'react', 'nodejs',
  'typescript', 'python', 'spring-security', 'git', 'jenkins', 'gitlab',
];

const CATEGORY_TAGS = [
  'configuration', 'build-failure', 'deployment', 'connectivity', 'performance',
  'dependency-conflict', 'permissions', 'data-loss', 'security', 'ui-rendering',
  'database', 'caching', 'logging', 'scheduling',
];

const ENVIRONMENT_TAGS = ['development', 'staging', 'production', 'ci'];

const LAYER_TAGS = ['frontend', 'backend', 'database', 'infra', 'ci-cd', 'mobile'];

async function seed() {
  console.log('Seeding IQZ KB…');

  // --- users ------------------------------------------------------------
  const author = await pool.query(
    `INSERT INTO users (keycloak_sub, email, display_name, role)
     VALUES ('seed-system', 'seed@iqz.local', 'IQZ Seed', 'admin')
     ON CONFLICT (keycloak_sub) DO UPDATE SET display_name = EXCLUDED.display_name
     RETURNING id`,
  );
  const authorId = author.rows[0].id;

  // --- clients and projects --------------------------------------------
  const clients = [
    { slug: 'acme', name: 'Acme Corporation', description: 'Retail platform rebuild' },
    { slug: 'globex', name: 'Globex Industries', description: 'Manufacturing telemetry' },
  ];

  const clientIds = {};

  for (const client of clients) {
    const result = await pool.query(
      `INSERT INTO clients (slug, name, description)
       VALUES ($1, $2, $3)
       ON CONFLICT (slug) WHERE deleted_at IS NULL DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [client.slug, client.name, client.description],
    );
    clientIds[client.slug] = result.rows[0].id;
  }

  // The author needs access to the clients whose articles it writes. Without
  // this grant the Row Level Security policies correctly hide those articles
  // from their own author, and the seeded content looks like it is missing.
  for (const clientId of Object.values(clientIds)) {
    await pool.query(
      `INSERT INTO user_client_access (user_id, client_id, source)
       VALUES ($1, $2, 'manual')
       ON CONFLICT (user_id, client_id) DO NOTHING`,
      [authorId, clientId],
    );
  }

  const projects = [
    {
      client: 'acme',
      slug: 'checkout',
      name: 'Checkout Service',
      description: 'Spring Boot order and payment service',
      stack: ['java', 'spring-boot', 'postgresql'],
    },
    {
      client: 'acme',
      slug: 'storefront',
      name: 'Storefront',
      description: 'React customer-facing storefront',
      stack: ['typescript', 'react', 'nodejs'],
    },
    {
      client: 'globex',
      slug: 'telemetry',
      name: 'Telemetry Pipeline',
      description: 'Kafka ingestion and time-series storage',
      stack: ['java', 'kafka', 'postgresql'],
    },
  ];

  const projectIds = {};

  for (const project of projects) {
    const result = await pool.query(
      `INSERT INTO projects (client_id, slug, name, description, tech_stack)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (client_id, slug) WHERE deleted_at IS NULL DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [
        clientIds[project.client],
        project.slug,
        project.name,
        project.description,
        project.stack,
      ],
    );
    projectIds[`${project.client}/${project.slug}`] = result.rows[0].id;
  }

  // --- tags -------------------------------------------------------------
  const tagIds = new Map();

  const seedTags = async (slugs, kind, canonical) => {
    for (const slug of slugs) {
      const displayName = slug
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
      const result = await pool.query(
        `INSERT INTO tags (slug, display_name, kind, is_canonical, created_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (slug) WHERE deleted_at IS NULL DO UPDATE SET kind = EXCLUDED.kind
         RETURNING id`,
        [slug, displayName, kind, canonical, authorId],
      );
      tagIds.set(slug, result.rows[0].id);
    }
  };

  await seedTags(TECHNOLOGY_TAGS, 'technology', true);
  await seedTags(CATEGORY_TAGS, 'category', true);
  await seedTags(ENVIRONMENT_TAGS, 'environment', true);
  await seedTags(LAYER_TAGS, 'layer', true);

  // --- articles ---------------------------------------------------------
  const articles = [
    {
      slug: 'hikari-connection-pool-exhausted',
      title: 'HikariPool connection timeout under sustained load',
      symptom:
        'Checkout service requests start failing after about 20 minutes of steady traffic with "Connection is not available, request timed out after 30000ms".',
      errorSignature: `java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 30000ms.
	at com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:196)
	at com.zaxxer.hikari.pool.HikariPool.createTimeoutException(HikariPool.java:696)
	at com.acme.checkout.OrderService.reserve(OrderService.java:142)
	at com.acme.checkout.OrderController.create(OrderController.java:57)`,
      rootCause:
        'The pool was sized for peak load, but a slow query on the orders table held connections open for the full statement timeout. Because every request in the request pool also touches the database, the pool ran dry and requests queued behind it.',
      solutionMd: `Increasing the pool size only postpones the problem. Fix the query first, then size the pool for the result.

\`\`\`sql
-- The query behind the slow endpoint. It scans the whole orders table
-- because the composite index is missing the status column.
EXPLAIN ANALYZE
SELECT o.id, o.total
  FROM orders o
  JOIN customers c ON c.id = o.customer_id
 WHERE o.created_at > now() - interval '1 day'
   AND o.status = 'PENDING'
 ORDER BY o.created_at DESC;
\`\`\`

Add the index the query was missing:

\`\`\`sql
CREATE INDEX CONCURRENTLY idx_orders_status_created
    ON orders (status, created_at DESC)
 WHERE status = 'PENDING';
\`\`\`

Then raise the pool ceiling to give headroom, and cap the statement timeout
so a slow query fails fast instead of holding a connection:

\`\`\`yaml
spring:
  datasource:
    hikari:
      maximum-pool-size: 30
      minimum-idle: 5
      connection-timeout: 10000
  datasource:
    hikari:
      maximum-pool-size: 30
\`\`\`

Set a statement timeout at the database level too, so it applies regardless
of the application pool:

\`\`\`sql
ALTER ROLE checkout_service SET statement_timeout = '15s';
\`\`\`

Watch \`hikaricp.connections.usage\` after deploying. If usage sits near the
ceiling, the bottleneck is upstream of the pool.`,
      classification: 'client_internal',
      client: 'acme',
      project: 'acme/checkout',
      versionScope: 'Spring Boot 3.2.x, HikariCP 5.1.x, Postgres 15',
      tags: ['spring-boot', 'java', 'postgresql', 'performance', 'database', 'production'],
      published: true,
    },
    {
      slug: 'jwt-filter-npe-missing-claim',
      title: 'NullPointerException in JWT authentication filter when the claim is absent',
      symptom:
        'Authentication succeeds in staging but every request fails with a 500 in production. The stack trace points at the token parsing code, not the filter.',
      errorSignature: `java.lang.NullPointerException: Cannot invoke "java.util.List.get(int)" because "claims" is null
	at com.acme.security.JwtDecoder.decode(JwtDecoder.java:64)
	at com.acme.security.JwtAuthFilter.doFilter(JwtAuthFilter.java:38)
	at org.springframework.web.filter.OncePerRequestFilter.doFilter(OncePerRequestFilter.java:117)`,
      rootCause:
        'The identity provider omits the "scopes" claim entirely when a token carries no scopes. The decoder assumed the claim was always present and called `.get(0)` on a null list.',
      solutionMd: `Treat a missing claim as an empty list rather than dereferencing it. This is
the general shape of the fix: the decoder must distinguish "absent" from
"empty", and both from "malformed".

\`\`\`java
public final class JwtDecoder {

    public List<String> decodeScopes(Jwt jwt) {
        Object raw = jwt.getClaim("scopes");
        if (raw == null) {
            return List.of();
        }
        if (!(raw instanceof List<?> list)) {
            throw new IllegalArgumentException("Claim 'scopes' is not a list");
        }
        return list.stream()
                .map(String::valueOf)
                .toList();
    }
}
\`\`\`

Validate the claim shape at the edge as well, so a malformed token is
rejected with 401 rather than a 500 from deep in the stack:

\`\`\`java
@Bean
SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
    http.authorizeHttpRequests(auth -> auth
            .requestMatchers("/actuator/health").permitAll()
            .anyRequest().authenticated())
        .oauth2ResourceServer(oauth -> oauth.jwt(Customizer.withDefaults()));
    return http.build();
}
\`\`\`

Add a regression test that decodes a token with no scopes claim:

\`\`\`java
@Test
void decodesTokenWithNoScopesClaim() {
    Jwt jwt = Jwt.withTokenValue("token")
            .header("alg", "none")
            .claim("sub", "user-1")
            .build();

    assertThat(decoder.decodeScopes(jwt)).isEmpty();
}
\`\`\``,
      classification: 'general_knowledge',
      versionScope: 'Spring Boot 3.2.x, Spring Security 6.2.x',
      tags: ['spring-boot', 'java', 'spring-security', 'null-pointer-exception'],
      published: true,
    },
    {
      slug: 'nginx-502-after-container-restart',
      title: '502 Bad Gateway from nginx after a container restart',
      symptom:
        'The application is healthy from inside the container, but nginx returns 502 for every request. It starts working again after the upstream is reloaded.',
      errorSignature: `nginx error log:
2024/03/11 09:14:22 [error] 1234#1234: *871 connect() failed (111: Connection refused) while connecting to upstream, client: 10.2.4.9, server: app.internal, request: "GET /health HTTP/1.1", upstream: "http://10.42.0.7:8080/health"
2024/03/11 09:14:23 [warn] 1234#1234: *871 upstream server temporarily disabled while connecting to upstream`,
      rootCause:
        'nginx resolves the upstream hostname once at startup and caches the address. After the container restarted with a new IP, nginx was still routing to the old one.',
      solutionMd: `The fix is to make nginx resolve the upstream on each request rather than
caching the address at startup.

\`\`\`nginx
upstream app {
    # Resolve the name at request time instead of caching it at startup.
    resolver 127.0.0.11 valid=10s ipv6=off;
    server app.internal:8080 resolve;
}
\`\`\`

For Kubernetes, the equivalent is to point at the Service DNS name and let
the client resolve it per connection:

\`\`\`yaml
upstream:
  app:
    servers:
      - app.default.svc.cluster.local:8080
\`\`\`

Note the trade-off: per-request DNS resolution adds a lookup to the request
path. That is acceptable because the lookup is cached by the resolver for
\`valid=10s\`, and correctness after a pod restart matters more than a
sub-millisecond saving.`,
      classification: 'general_knowledge',
      versionScope: 'nginx 1.25, Docker',
      tags: ['nginx', 'docker', 'kubernetes', 'connectivity', 'deployment'],
      published: true,
    },
    {
      slug: 'kafka-consumer-lag-after-partition-rebalance',
      title: 'Kafka consumer lag grows steadily after a partition rebalance',
      symptom:
        'Consumer lag on the telemetry topic climbs every hour and never recovers, even though processing time per message is normal.',
      errorSignature: `org.apache.kafka.clients.consumer.internals.AbstractCoordinator: Coordinator node not available
org.apache.kafka.common.errors.TimeoutException: Timeout expired while awaiting topic metadata
	at org.apache.kafka.clients.consumer.KafkaConsumer.poll(KafkaConsumer.java:1262)
	at com.globex.telemetry.LagMonitor.poll(LagMonitor.java:71)`,
      rootCause:
        'The consumer group exceeded the maximum number of tasks per consumer after the partition count grew, so some partitions were never assigned to any consumer and their offsets never advanced.',
      solutionMd: `Check whether partitions are actually assigned, not merely whether the
consumer is running.

\`\`\`bash
# Which partitions does this consumer own?
kafka-consumer-groups \\
  --bootstrap-server kafka:9092 \\
  --describe \\
  --group telemetry-consumers \\
  --member-id telemetry-consumer-1
\`\`\`

The fix is to run more consumer instances than there are partitions, so
every partition has an owner:

\`\`\`yaml
# A partition with no consumer is a partition that never advances.
partitions: 12
replicas: 12
consumers:
  # Must be <= partitions, and every partition needs an owner.
  instances: 12
  config:
    max.poll.interval.ms: 300000
\`\`\`

Also confirm the consumer is not being evicted by the session timeout, which
produces the same symptom:

\`\`\`bash
kafka-consumer-groups \\
  --bootstrap-server kafka:9092 \\
  --describe \\
  --group telemetry-consumers
\`\`\`

If \`max.poll.interval.ms\` is shorter than the worst-case processing time
for a batch, the consumer is repeatedly kicked mid-batch.`,
      classification: 'client_internal',
      client: 'globex',
      project: 'globex/telemetry',
      versionScope: 'Kafka 3.6, Spring Kafka 3.1',
      tags: ['kafka', 'java', 'performance', 'backend', 'production'],
      published: true,
    },
  ];

  for (const article of articles) {
    const codeText = parseCodeBlocks(article.solutionMd)
      .map((block) => block.content)
      .join('\n');

    const fingerprint = article.errorSignature
      ? computeFingerprint(article.errorSignature)
      : null;

    const result = await pool.query(
      `INSERT INTO articles (
         slug, title, symptom, error_signature, error_fingerprint, root_cause,
         solution_md, code_text, classification, client_id, project_id,
         version_scope, status, created_by, published_by, published_at
       )
       VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
         $14, $15, $16
       )
       ON CONFLICT (slug) WHERE deleted_at IS NULL DO UPDATE SET
         title = EXCLUDED.title,
         symptom = EXCLUDED.symptom,
         error_signature = EXCLUDED.error_signature,
         error_fingerprint = EXCLUDED.error_fingerprint,
         root_cause = EXCLUDED.root_cause,
         solution_md = EXCLUDED.solution_md,
         code_text = EXCLUDED.code_text,
         classification = EXCLUDED.classification,
         client_id = EXCLUDED.client_id,
         project_id = EXCLUDED.project_id,
         version_scope = EXCLUDED.version_scope,
         updated_at = now()
       RETURNING id`,
      [
        article.slug,
        article.title,
        article.symptom,
        article.errorSignature,
        fingerprint,
        article.rootCause,
        article.solutionMd,
        codeText,
        article.classification,
        article.client ? clientIds[article.client] : null,
        article.project ? projectIds[article.project] : null,
        article.versionScope ?? null,
        article.published ? 'published' : 'draft',
        authorId,
        authorId,
        article.published ? new Date() : null,
      ],
    );

    const articleId = result.rows[0].id;

    // Code blocks.
    const blocks = parseCodeBlocks(article.solutionMd);
    await pool.query('DELETE FROM article_code_blocks WHERE article_id = $1', [articleId]);

    for (let index = 0; index < blocks.length; index++) {
      await pool.query(
        `INSERT INTO article_code_blocks (article_id, position, language, content, content_hash)
         VALUES ($1, $2, $3, $4, $5)`,
        [articleId, index, blocks[index].language, blocks[index].content, blocks[index].content_hash],
      );
    }

    // Tags.
    await pool.query('DELETE FROM article_tags WHERE article_id = $1', [articleId]);

    for (const slug of article.tags ?? []) {
      const tag = await pool.query('SELECT id FROM tags WHERE slug = $1', [slug]);
      if (tag.rows.length === 0) {
        const created = await pool.query(
          `INSERT INTO tags (slug, display_name, kind, is_canonical, created_by)
           VALUES ($1, $2, 'freeform', false, $3)
           ON CONFLICT (slug) WHERE deleted_at IS NULL DO UPDATE SET display_name = EXCLUDED.display_name
           RETURNING id`,
          [slug, slug, authorId],
        );
        await pool.query(
          `INSERT INTO article_tags (article_id, tag_id, source) VALUES ($1, $2, 'author')
           ON CONFLICT DO NOTHING`,
          [articleId, created.rows[0].id],
        );
      } else {
        await pool.query(
          `INSERT INTO article_tags (article_id, tag_id, source) VALUES ($1, $2, 'author')
           ON CONFLICT DO NOTHING`,
          [articleId, tag.rows[0].id],
        );
      }
    }
  }

  console.log(`Seeded ${articles.length} articles, ${clients.length} clients, ${projects.length} projects.`);
  // The credentials are not printed. They are development fixtures, and a
  // credential in a build log is a credential in a place nobody watches.
  console.log('Sign in at http://localhost:5173 with the seeded development account.');
  console.log('The credentials are in README.md and in the realm export.');
}

seed()
  .then(() => pool.end())
  .catch((error) => {
    console.error(describeError(error));
    pool.end();
    process.exit(1);
  });
