/* eslint-disable no-console */
/**
 * Performance seed data.
 *
 * The seed in `seed.js` proves the search paths work: four articles, hand
 * written, each one exercising a different retrieval route. That is the
 * right shape for a correctness check and the wrong shape for a performance
 * check: a page with four rows tells you nothing about how the page behaves
 * with a thousand.
 *
 * This script generates a realistic corpus instead:
 *
 *   - clients, projects and developers in a plausible org shape
 *   - ~1200 articles drawn from 30 problem archetypes, each with a real
 *     stack trace, a real cause and a real multi-block fix
 *   - verifications, comments, bookmarks and revisions, so the cards show
 *     the badges they are supposed to show
 *   - a search history, including zero-result searches, so the unmet
 *     demand dashboard has a work queue in it
 *
 * Everything it creates is marked, so it can be removed again without
 * touching the hand-written seed:
 *
 *   clients / projects / articles   slug begins with `perf-`
 *   users                           keycloak_sub begins with `perf-`
 *   tags                            created_by points at the perf admin
 *
 * Running it again replaces the corpus rather than adding to it, in both
 * modes. The slugs are derived from the archetype and the index, so a
 * second run writes the same ones; the rows of the previous run are
 * removed first and the children go with them, through the foreign keys.
 * With the default `--reset=true` the whole corpus goes, including the
 * rows this run does not write. With `--reset=false` only the rows this
 * run touches are replaced, and the rest of the corpus is left alone.
 *
 * Usage:
 *
 *   npm run db:seed:perf
 *   npm run db:seed:perf -- --articles=3000 --reset=false
 *
 * Options (env vars or CLI flags):
 *
 *   PERF_ARTICLES    number of articles to generate       (default 1200)
 *   PERF_COMMENTS    number of comments to generate        (default 900)
 *   PERF_SEARCHES    number of search queries to generate  (default 2500)
 *   PERF_BOOKMARKS   number of bookmarks to generate       (default 400)
 *   PERF_SEED        PRNG seed: same seed, same corpus   (default 20241124)
 *   PERF_RESET       remove the whole previous corpus     (default true)
 */
const path = require('path');
const { createHash } = require('crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('seed-perf.js');

const { Pool } = require('pg');

const pool = new Pool({
  connectionString:
    process.env.DATABASE_MIGRATION_URL ||
    'postgres://postgres:postgres@localhost:5432/iqz_kb',
});

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

function arg(name, fallback) {
  const flag = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (flag) return flag.split('=')[1];
  const env = process.env[`PERF_${name.toUpperCase()}`];
  if (env !== undefined && env !== '') return env;
  return fallback;
}

const CONFIG = {
  articles: Number(arg('articles', 1200)),
  comments: Number(arg('comments', 900)),
  searches: Number(arg('searches', 2500)),
  bookmarks: Number(arg('bookmarks', 400)),
  seed: Number(arg('seed', 20241124)),
  reset: String(arg('reset', 'true')) !== 'false',
};

const PREFIX = 'perf-';

// ---------------------------------------------------------------------------
// Deterministic randomness
//
// A fixed seed means the same corpus every run, so a performance number
// measured yesterday is comparable with one measured today.
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rnd = mulberry32(CONFIG.seed);

const rand = () => rnd();
const randInt = (min, max) => min + Math.floor(rnd() * (max - min + 1));
const pick = (list) => list[Math.floor(rnd() * list.length)];
const chance = (probability) => rnd() < probability;

function pickMany(list, count) {
  const copy = [...list];
  const out = [];
  for (let i = 0; i < count && copy.length > 0; i++) {
    out.push(copy.splice(Math.floor(rnd() * copy.length), 1)[0]);
  }
  return out;
}

/** A date `daysAgo` in the past, with a random hour. */
function daysAgo(days, hour) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour ?? randInt(7, 20), randInt(0, 59), randInt(0, 59), 0);
  return d;
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

const CLIENTS = [
  { slug: 'acme', name: 'Acme Corporation', description: 'Retail platform rebuild' },
  { slug: 'globex', name: 'Globex Industries', description: 'Manufacturing telemetry' },
  { slug: 'initech', name: 'Initech', description: 'Enterprise portal and reporting' },
  { slug: 'umbrella', name: 'Umbrella Health', description: 'Claims and patient billing' },
  { slug: 'hooli', name: 'Hooli', description: 'Data platform and streaming ingest' },
  { slug: 'soylent', name: 'Soylent Foods', description: 'Subscription fulfilment' },
  { slug: 'vehement', name: 'Vehement Capital', description: 'Risk and settlement' },
  { slug: 'wayne', name: 'Wayne Logistics', description: 'Fleet routing and telematics' },
  { slug: 'stark', name: 'Stark Industries', description: 'Industrial telemetry and forecasting' },
  { slug: 'tyrell', name: 'Tyrell Corporation', description: 'Subscription billing platform' },
  { slug: 'cyberdyne', name: 'Cyberdyne Systems', description: 'Legacy ERP integration' },
  { slug: 'wonka', name: 'Wonka Foods', description: 'Order management and fulfilment' },
];

const PROJECTS = [
  { client: 'acme', slug: 'checkout', name: 'Checkout Service', stack: ['java', 'spring-boot', 'postgresql'] },
  { client: 'acme', slug: 'storefront', name: 'Storefront', stack: ['typescript', 'react', 'nodejs'] },
  { client: 'acme', slug: 'inventory', name: 'Inventory', stack: ['java', 'spring-boot', 'kafka'] },
  { client: 'globex', slug: 'telemetry', name: 'Telemetry Pipeline', stack: ['java', 'kafka', 'postgresql'] },
  { client: 'globex', slug: 'plant-dashboard', name: 'Plant Dashboard', stack: ['typescript', 'react'] },
  { client: 'initech', slug: 'portal', name: 'Employee Portal', stack: ['java', 'spring-boot', 'postgresql'] },
  { client: 'initech', slug: 'reporting', name: 'Reporting Batch', stack: ['python', 'postgresql'] },
  { client: 'umbrella', slug: 'claims', name: 'Claims Processing', stack: ['java', 'spring-boot', 'postgresql'] },
  { client: 'umbrella', slug: 'billing', name: 'Patient Billing', stack: ['java', 'spring-boot', 'redis'] },
  { client: 'hooli', slug: 'ingest', name: 'Streaming Ingest', stack: ['java', 'kafka', 'docker'] },
  { client: 'hooli', slug: 'warehouse', name: 'Data Warehouse', stack: ['python', 'postgresql'] },
  { client: 'soylent', slug: 'subscriptions', name: 'Subscriptions', stack: ['java', 'spring-boot', 'mysql'] },
  { client: 'soylent', slug: 'delivery', name: 'Delivery Tracking', stack: ['typescript', 'react', 'nodejs'] },
  { client: 'vehement', slug: 'settlement', name: 'Settlement Engine', stack: ['java', 'spring-boot', 'postgresql'] },
  { client: 'vehement', slug: 'risk', name: 'Risk Scoring', stack: ['python', 'redis'] },
  { client: 'wayne', slug: 'routing', name: 'Route Planner', stack: ['java', 'spring-boot', 'postgresql'] },
  { client: 'wayne', slug: 'telematics', name: 'Telematics Feed', stack: ['python', 'kafka'] },
  { client: 'stark', slug: 'forecasting', name: 'Demand Forecasting', stack: ['python', 'postgresql'] },
  { client: 'stark', slug: 'device-agent', name: 'Device Agent', stack: ['typescript', 'nodejs', 'docker'] },
  { client: 'tyrell', slug: 'billing-engine', name: 'Billing Engine', stack: ['java', 'spring-boot', 'mysql'] },
  { client: 'tyrell', slug: 'dunning', name: 'Dunning Service', stack: ['java', 'spring-boot', 'postgresql'] },
  { client: 'cyberdyne', slug: 'erp-sync', name: 'ERP Sync', stack: ['java', 'spring-boot', 'postgresql'] },
  { client: 'cyberdyne', slug: 'legacy-portal', name: 'Legacy Portal', stack: ['javascript', 'postgresql'] },
  { client: 'wonka', slug: 'order-management', name: 'Order Management', stack: ['java', 'spring-boot', 'postgresql'] },
  { client: 'wonka', slug: 'fulfilment', name: 'Fulfilment Planner', stack: ['python', 'postgresql'] },
];

const JAVA_PACKAGES = [
  'com.acme.checkout', 'com.acme.storefront', 'com.globex.telemetry',
  'com.initech.portal', 'com.umbrella.claims', 'com.hooli.ingest',
  'com.soylent.subscriptions', 'com.vehement.settlement', 'com.wayne.routing',
  'com.stark.forecasting', 'com.tyrell.billing', 'com.cyberdyne.erp',
  'com.wonka.orders',
];

const JAVA_SERVICES = [
  'OrderService', 'PaymentService', 'InventoryService', 'CheckoutService',
  'CustomerService', 'ShipmentService', 'PricingService', 'RefundService',
  'NotificationService', 'LedgerService', 'SettlementService', 'ClaimService',
];

const JAVA_METHODS = [
  'reserve', 'confirm', 'capture', 'reconcile', 'settle', 'allocate',
  'dispatch', 'reprice', 'cancel', 'sync',
];

const TABLES = [
  'orders', 'order_items', 'payments', 'refunds', 'shipments', 'customers',
  'invoices', 'ledger_entries', 'price_rules', 'stock_levels', 'claims',
  'subscriptions', 'devices', 'routes',
];

const HOSTS = [
  'app.internal', 'db.internal', 'cache.internal', 'kafka.internal',
  'billing-gateway.internal', 'erp.internal', 'search.internal',
];

const JS_COMPONENTS = [
  'CheckoutForm', 'ProductGrid', 'CartSummary', 'PaymentPanel',
  'OrderHistory', 'AddressPicker', 'SearchResults', 'PriceBreakdown',
  'InventoryBanner', 'SubscriptionToggle',
];

const PY_MODULES = [
  'pricing_engine', 'etl_pipeline', 'reconciliation', 'inventory_sync',
  'report_builder', 'feature_store', 'demand_model', 'settlement_ledger',
];

const TECHS = [
  'spring-boot', 'spring', 'java', 'spring-data-jpa', 'hibernate', 'postgresql',
  'mysql', 'redis', 'kafka', 'rabbitmq', 'elasticsearch', 'docker',
  'kubernetes', 'nginx', 'react', 'nodejs', 'typescript', 'python',
  'spring-security', 'maven', 'gradle', 'flyway', 'liquibase', 'testcontainers',
  'jackson', 'vite', 'webpack', 'axios',
];

const CATEGORIES = [
  'configuration', 'build-failure', 'deployment', 'connectivity', 'performance',
  'dependency-conflict', 'permissions', 'data-loss', 'security',
  'ui-rendering', 'database', 'caching', 'logging', 'scheduling', 'migration',
  'serialization', 'observability', 'networking', 'testing', 'memory-leak',
  'concurrency', 'timeouts', 'containerisation', 'ssl', 'rate-limiting',
];

const ENVIRONMENTS = ['development', 'staging', 'production', 'ci'];

const LAYERS = [
  'frontend', 'backend', 'database', 'infra', 'ci-cd', 'api', 'messaging',
  'observability',
];

const FREEFORM_TAGS = [
  'retry-policy', 'legacy-endpoint', 'feature-flag', 'canary', 'blue-green',
  'hot-path', 'batch-window', 'data-migration', 'client-specific', 'tech-debt',
  'oncall-playbook', 'runbook',
];

// ---------------------------------------------------------------------------
// Helpers for building article content
// ---------------------------------------------------------------------------

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/** A Java stack trace. Line numbers vary, which is the point. */
function javaTrace(exception, frames) {
  const lines = [exception];
  frames.forEach((frame) => {
    lines.push(
      `\tat ${frame.className}.${frame.method}(${frame.file}:${randInt(20, 900)})`,
    );
  });
  return lines.join('\n');
}

/** Mirrors the API's fingerprinting, so seeded articles are matchable. */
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
  return sha256(normalised);
}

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
      content_hash: sha256(content),
    });
  }

  return blocks;
}

/** Slugify, matching the API. */
function slugify(value) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

// ---------------------------------------------------------------------------
// Problem archetypes
//
// Each archetype produces a title phrased as a symptom, a stack trace that
// can be pasted into the search box, a root cause and a fix with two to four
// code blocks. The archetypes are weighted so the corpus looks like a real
// knowledge base: a few problems dominate, most appear once or twice.
// ---------------------------------------------------------------------------

const ARCHETYPES = [
  {
    id: 'hikari-pool-exhausted',
    weight: 4,
    tags: ['spring-boot', 'java', 'postgresql', 'performance', 'database', 'backend'],
    errorCode: 'SQLTransientConnectionException',
    build(c) {
      return {
        title: `HikariPool connection timeout under sustained load in ${c.service}`,
        symptom: `${c.service} requests start failing after about ${randInt(15, 45)} minutes of steady traffic with "Connection is not available, request timed out after 30000ms". The database itself shows no lock waits.`,
        errorSignature: javaTrace(
          'java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 30000ms.',
          [
            { className: 'com.zaxxer.hikari.pool.HikariPool', method: 'getConnection', file: 'HikariPool.java' },
            { className: 'com.zaxxer.hikari.pool.HikariPool', method: 'createTimeoutException', file: 'HikariPool.java' },
            { className: `${c.pkg}.${c.service}`, method: c.method, file: `${c.service}.java` },
            { className: `${c.pkg}.${c.service}Controller`, method: 'create', file: `${c.service}Controller.java` },
          ],
        ),
        rootCause: `The pool was sized for peak load, but a slow query against ${c.table} held connections open for the full statement timeout. Every request in the request pool also touches the database, so the pool ran dry and requests queued behind it.`,
        solutionMd: `Increasing the pool size only postpones the problem. Fix the query first, then size the pool for the result.

\`\`\`sql
EXPLAIN ANALYZE
SELECT o.id, o.total
  FROM ${c.table} o
  JOIN customers c ON c.id = o.customer_id
 WHERE o.created_at > now() - interval '1 day'
   AND o.status = 'PENDING'
 ORDER BY o.created_at DESC;
\`\`\`

Add the index the query was missing:

\`\`\`sql
CREATE INDEX CONCURRENTLY idx_${c.table}_status_created
    ON ${c.table} (status, created_at DESC)
 WHERE status = 'PENDING';
\`\`\`

Then raise the pool ceiling to give headroom, and cap the statement timeout so a slow query fails fast instead of holding a connection:

\`\`\`yaml
spring:
  datasource:
    hikari:
      maximum-pool-size: 30
      minimum-idle: 5
      connection-timeout: 10000
\`\`\`

Set a statement timeout at the database level too, so it applies regardless of the application pool:

\`\`\`sql
ALTER ROLE ${c.service.toLowerCase()}_service SET statement_timeout = '15s';
\`\`\`

Watch \`hikaricp.connections.usage\` after deploying. If usage sits near the ceiling, the bottleneck is upstream of the pool.`,
        versionScope: 'Spring Boot 3.2.x, HikariCP 5.1.x, Postgres 15',
      };
    },
  },

  {
    id: 'null-pointer-missing-claim',
    weight: 4,
    tags: ['spring-boot', 'java', 'spring-security', 'ui-rendering', 'backend'],
    errorCode: 'NullPointerException',
    build(c) {
      return {
        title: `NullPointerException in ${c.service} when the "${c.claim}" claim is absent`,
        symptom: `Authentication succeeds but every request fails with a 500. The stack trace points at the token parsing code rather than the filter, which is what makes it hard to place.`,
        errorSignature: javaTrace(
          `java.lang.NullPointerException: Cannot invoke "java.util.List.get(int)" because "${c.claim}" is null`,
          [
            { className: `${c.pkg}.security.JwtDecoder`, method: 'decode', file: 'JwtDecoder.java' },
            { className: `${c.pkg}.security.JwtAuthFilter`, method: 'doFilter', file: 'JwtAuthFilter.java' },
            { className: 'org.springframework.web.filter.OncePerRequestFilter', method: 'doFilter', file: 'OncePerRequestFilter.java' },
          ],
        ),
        rootCause: `The identity provider omits the "${c.claim}" claim entirely when a token carries no ${c.claim}. The decoder assumed the claim was always present and called \`.get(0)\` on a null list.`,
        solutionMd: `Treat a missing claim as an empty list rather than dereferencing it. This is the general shape of the fix: the decoder must distinguish "absent" from "empty", and both from "malformed".

\`\`\`java
public final class JwtDecoder {

    public List<String> decodeScopes(Jwt jwt) {
        Object raw = jwt.getClaim("${c.claim}");
        if (raw == null) {
            return List.of();
        }
        if (!(raw instanceof List<?> list)) {
            throw new IllegalArgumentException("Claim '${c.claim}' is not a list");
        }
        return list.stream()
                .map(String::valueOf)
                .toList();
    }
}
\`\`\`

Validate the claim shape at the edge as well, so a malformed token is rejected with 401 rather than a 500 from deep in the stack:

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

Add a regression test that decodes a token with no ${c.claim} claim:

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
        versionScope: 'Spring Boot 3.2.x, Spring Security 6.2.x',
      };
    },
  },

  {
    id: 'sqlstate-missing-relation',
    weight: 3,
    tags: ['postgresql', 'database', 'migration', 'deployment', 'backend'],
    errorCode: 'SQLStateException',
    build(c) {
      return {
        title: `SQLSTATE[42P01]: relation "${c.table}" does not exist after deploying ${c.service}`,
        symptom: `The application starts cleanly and every request that touches ${c.table} fails. The error names a table that is present in the development database but not in the one the pod is talking to.`,
        errorSignature: javaTrace(
          `org.springframework.dao.DataIntegrityViolationException: could not extract result set; nested exception is org.postgresql.util.PSQLException: ERROR: relation "${c.table}" does not exist`,
          [
            { className: 'org.springframework.orm.jpa.vendor.HibernateJpaDialect', method: 'convertHibernateAccessException', file: 'HibernateJpaDialect.java' },
            { className: `${c.pkg}.${c.service}Repository`, method: 'findAll', file: `${c.service}Repository.java` },
          ],
        ),
        rootCause: `The pod is connected to a different database than the migration was applied to. The migration ran against the primary, but the read replica in the connection string has not had the migration applied, so the table is missing there.`,
        solutionMd: `Check which database the failing connection actually points at, before reaching for the migration again:

\`\`\`bash
kubectl exec deploy/${c.service} -- env | grep -i datasource
psql "$DATABASE_URL" -c '\\dt ${c.table}'
\`\`\`

Migrations have to run against the replica as well. Add the replica to the migration targets:

\`\`\`yaml
spring:
  flyway:
    url: jdbc:postgresql://replica.internal:5432/iqz
    locations: classpath:db/migration
\`\`\`

And make the application refuse to start rather than fail per request:

\`\`\`yaml
spring:
  jpa:
    hibernate:
      ddl-auto: validate
\`\`\`

With \`validate\`, a missing table fails the health check at startup, and the rollout stops instead of serving 500s.`,
        versionScope: 'Spring Boot 3.2.x, Hibernate 6.4, Postgres 15',
      };
    },
  },

  {
    id: 'postgres-deadlock',
    weight: 3,
    tags: ['postgresql', 'database', 'concurrency', 'performance', 'backend'],
    errorCode: 'DeadlockLoserDataAccessException',
    build(c) {
      return {
        title: `Deadlock detected between two transactions updating ${c.table} and ${c.table2}`,
        symptom: `A low but constant rate of failed requests, always in pairs, always involving the same two tables. The failing requests are never the same request twice.`,
        errorSignature: javaTrace(
          `org.springframework.dao.CannotAcquireLockException: could not execute statement [ERROR: deadlock detected]`,
          [
            { className: 'org.postgresql.core.v3.QueryExecutorImpl', method: 'execute', file: 'QueryExecutorImpl.java' },
            { className: `${c.pkg}.${c.service}`, method: c.method, file: `${c.service}.java` },
          ],
        ),
        rootCause: `Two transactions take the same two rows in opposite order. The settlement path locks ${c.table} then ${c.table2}; the reconciliation path locks ${c.table2} then ${c.table}. Postgres detects the cycle and kills one of them.`,
        solutionMd: `Deadlocks are a locking-order problem, not a retry problem. Fix the order first.

\`\`\`sql
-- Deadlock detail from the server log shows both statements.
SELECT deadlocks, deadlocks_last_xact_commit FROM pg_stat_database WHERE datname = current_database();
\`\`\`

Acquire the locks in the same order in both paths. A repository method that always locks by primary key, in ascending order, removes the cycle:

\`\`\`java
@Transactional
public void settle(Set<Long> ledgerIds, Set<Long> orderIds) {
    // Always the lower id first, in every code path.
    var ids = Stream.concat(ledgerIds.stream(), orderIds.stream())
            .sorted()
            .toList();

    for (Long id : ids) {
        ledgerRepository.lockById(id);
    }
}
\`\`\`

Then retry the transient failures, which the deadlock detector will still produce occasionally:

\`\`\`yaml
spring:
  datasource:
    hikari:
      maximum-pool-size: 20
  retry:
    on: deadlock_detected, serialization_failure
    max-attempts: 3
\`\`\``,
        versionScope: 'Postgres 15, Spring Boot 3.2.x',
      };
    },
  },

  {
    id: 'kafka-consumer-rebalance',
    weight: 3,
    tags: ['kafka', 'java', 'messaging', 'performance', 'backend'],
    errorCode: 'TimeoutException',
    build(c) {
      return {
        title: `Kafka consumer stuck in a rebalance loop after the ${c.topic} partition count changed`,
        symptom: `Consumer lag on ${c.topic} climbs every hour and never recovers, even though processing time per message is normal. The logs show the group joining and leaving repeatedly.`,
        errorSignature: javaTrace(
          'org.apache.kafka.common.errors.TimeoutException: Timeout expired while awaiting topic metadata',
          [
            { className: 'org.apache.kafka.clients.consumer.KafkaConsumer', method: 'poll', file: 'KafkaConsumer.java' },
            { className: `${c.pkg}.${c.service}`, method: 'consume', file: `${c.service}.java` },
          ],
        ),
        rootCause: `The consumer group exceeded the maximum number of tasks per consumer after the partition count grew, so some partitions were never assigned to any consumer and their offsets never advanced. A second group member was also evicted by the session timeout, which produces the same symptom.`,
        solutionMd: `Check whether partitions are actually assigned, not merely whether the consumer is running.

\`\`\`bash
kafka-consumer-groups \\
  --bootstrap-server kafka:9092 \\
  --describe \\
  --group ${c.topic}-consumers \\
  --member-id ${c.topic}-consumer-1
\`\`\`

The fix is to run at least as many consumer instances as there are partitions, so every partition has an owner:

\`\`\`yaml
partitions: 12
replicas: 12
consumers:
  instances: 12
  config:
    max.poll.interval.ms: 300000
    session.timeout.ms: 45000
\`\`\`

Confirm the consumer is not being evicted by the session timeout, which produces the same symptom:

\`\`\`bash
kafka-consumer-groups \\
  --bootstrap-server kafka:9092 \\
  --describe \\
  --group ${c.topic}-consumers
\`\`\`

If \`max.poll.interval.ms\` is shorter than the worst-case processing time for a batch, the consumer is repeatedly kicked mid-batch.`,
        versionScope: 'Kafka 3.6, Spring Kafka 3.1',
      };
    },
  },

  {
    id: 'nginx-502-upstream',
    weight: 3,
    tags: ['nginx', 'docker', 'kubernetes', 'connectivity', 'infra'],
    errorCode: null,
    build(c) {
      return {
        title: `502 Bad Gateway from nginx after the ${c.service} container restarts`,
        symptom: `The application is healthy from inside the container, but nginx returns 502 for every request. It starts working again after the upstream is reloaded.`,
        errorSignature: `nginx error log:
${new Date(Date.now() - 86400000).toISOString().replace('T', ' ').slice(0, 19)} [error] 1234#1234: *871 connect() failed (111: Connection refused) while connecting to upstream, client: 10.2.4.9, server: ${c.host}, request: "GET /health HTTP/1.1", upstream: "http://10.42.0.7:${c.port}/health"
${new Date(Date.now() - 86390000).toISOString().replace('T', ' ').slice(0, 19)} [warn] 1234#1234: *871 upstream server temporarily disabled while connecting to upstream`,
        rootCause: `nginx resolves the upstream hostname once at startup and caches the address. After the container restarted with a new IP, nginx was still routing to the old one.`,
        solutionMd: `The fix is to make nginx resolve the upstream on each request rather than caching the address at startup.

\`\`\`nginx
upstream app {
    # Resolve the name at request time instead of caching it at startup.
    resolver 127.0.0.11 valid=10s ipv6=off;
    server ${c.host}:${c.port} resolve;
}
\`\`\`

For Kubernetes, the equivalent is to point at the Service DNS name and let the client resolve it per connection:

\`\`\`yaml
upstream:
  app:
    servers:
      - ${c.service}.default.svc.cluster.local:${c.port}
\`\`\`

The trade-off is a lookup on the request path. That is acceptable because the resolver caches for \`valid=10s\`, and correctness after a pod restart matters more than a sub-millisecond saving.

\`\`\`bash
# Confirm the cached address is the stale one.
nslookup ${c.host}
curl -sv http://${c.host}:${c.port}/health 2>&1 | grep 'Connected to'
\`\`\``,
        versionScope: 'nginx 1.25, Docker 25, Kubernetes 1.29',
      };
    },
  },

  {
    id: 'oom-killed-pod',
    weight: 3,
    tags: ['kubernetes', 'java', 'memory-leak', 'performance', 'infra'],
    errorCode: 'OutOfMemoryError',
    build(c) {
      return {
        title: `${c.service} pod is OOMKilled after ${randInt(20, 90)} minutes of uptime`,
        symptom: `The pod restarts on a schedule rather than on demand, and the restart always happens once the heap has grown past its limit. Nothing in the application logs explains the exit; the container just disappears.`,
        errorSignature: javaTrace(
          'java.lang.OutOfMemoryError: Java heap space',
          [
            { className: `${c.pkg}.${c.service}`, method: c.method, file: `${c.service}.java` },
            { className: 'org.springframework.scheduling.support.ScheduledMethodRunnable', method: 'run', file: 'ScheduledMethodRunnable.java' },
          ],
        ),
        rootCause: `The scheduled job in ${c.service} accumulates every batch it has ever processed in an in-memory map, keyed by the partition. Nothing ever removes entries, so the heap grows until the container limit is hit.`,
        solutionMd: `The exit code is the tell. 137 means the kernel killed the process, not that the JVM threw:

\`\`\`bash
kubectl describe pod ${c.service}-6f9d | grep -A3 'Last State'
kubectl top pod ${c.service}-6f9d
\`\`\`

Capture a heap dump before the restart so the leak is visible rather than inferred:

\`\`\`yaml
env:
  - name: JAVA_TOOL_OPTIONS
    value: "-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/var/dumps"
\`\`\`

The fix is to stop keeping every partition in memory. Bound the cache and evict what is finished:

\`\`\`java
private final Map<Long, BatchState> active = Caffeine.newBuilder()
        .maximumSize(2_000)
        .expireAfterWrite(Duration.ofMinutes(30))
        .build();

public void onBatch(Batch batch) {
    active.put(batch.partitionId(), BatchState.from(batch));
}
\`\`\`

And drop the reference once the partition is complete:

\`\`\`java
public void onPartitionComplete(long partitionId) {
    active.invalidate(partitionId);
}
\`\`\``,
        versionScope: 'Java 21, Spring Boot 3.2.x, Kubernetes 1.29',
      };
    },
  },

  {
    id: 'react-max-update-depth',
    weight: 3,
    tags: ['react', 'typescript', 'ui-rendering', 'frontend'],
    errorCode: 'MaximumUpdateDepthExceededError',
    build(c) {
      return {
        title: `Maximum update depth exceeded in ${c.component} after the pricing props changed`,
        symptom: `The browser tab freezes and the console fills with "Maximum update depth exceeded". It happens only when the ${c.component} receives a new pricing object, which the parent recreates on every render.`,
        errorSignature: `Error: Maximum update depth exceeded. This can happen when a component calls setState inside componentWillUpdate or componentDidUpdate.
    at ${c.component} (src/components/${c.component}.tsx:${randInt(20, 300)}:${randInt(1, 60)})
    at commitRootImpl (react-dom.development.js:${randInt(10000, 30000)}:${randInt(1, 90)})`,
        rootCause: `The effect that normalises the props writes the normalised value back into state, and the state write re-triggers the effect. Because the parent passes a fresh object each time, the equality check inside the effect never holds.`,
        solutionMd: `The effect compares the incoming props with a value it stores, but it stores an object, so the comparison is always false. Compare the value that matters, not the reference:

\`\`\`tsx
export function ${c.component}({ price, currency }: Props) {
  const [total, setTotal] = useState(0);

  useEffect(() => {
    setTotal(price.amount * price.quantity);
  }, [price.amount, price.quantity]);
}
\`\`\`

Better still, derive it during render and remove the state entirely: derived state is the usual source of this loop:

\`\`\`tsx
export function ${c.component}({ price, currency }: Props) {
  const total = useMemo(
    () => price.amount * price.quantity,
    [price.amount, price.quantity],
  );
  return <span>{formatCurrency(total, currency)}</span>;
}
\`\`\`

If the parent really must be stopped from recreating the object, memoise it at the source:

\`\`\`tsx
const price = useMemo(() => ({ amount, quantity }), [amount, quantity]);
\`\`\``,
        versionScope: 'React 18.3, TypeScript 5.7, Vite 6',
      };
    },
  },

  {
    id: 'node-econnrefused',
    weight: 3,
    tags: ['nodejs', 'typescript', 'connectivity', 'backend', 'networking'],
    errorCode: 'ECONNREFUSED',
    build(c) {
      return {
        title: `ECONNREFUSED connecting to ${c.host}:${c.port} from the ${c.service} container`,
        symptom: `The call fails immediately rather than timing out, which is the clue: nothing is listening on the port the service was told to use, so the connection is refused at the TCP level.`,
        errorSignature: `Error: connect ECONNREFUSED ${c.host}:${c.port}
    at TCPConnectWrap.afterConnect [as oncomplete] (node:net:${randInt(1400, 1700)}:${randInt(10, 30)})`,
        rootCause: `The service reads the target host from an environment variable that is set to \`localhost\` in the compose file. Inside a container, localhost is the container itself, so the service was trying to connect to itself on a port nothing listened on.`,
        solutionMd: `Confirm the target the process is actually using:

\`\`\`bash
kubectl exec deploy/${c.service} -- printenv | grep -i upstream
kubectl exec deploy/${c.service} -- sh -c 'nc -zv ${c.host} ${c.port}'
\`\`\`

Service names resolve through DNS, so the target has to be the service name, not localhost:

\`\`\`yaml
env:
  - name: UPSTREAM_URL
    value: "http://${c.service}:${c.port}"
\`\`\`

A health check catches this at deploy time rather than on the first request:

\`\`\`typescript
const upstream = process.env.UPSTREAM_URL;
if (!upstream) {
  throw new Error('UPSTREAM_URL is not set');
}
const parsed = new URL(upstream);
if (parsed.hostname === 'localhost') {
  throw new Error('UPSTREAM_URL must not point at localhost inside a container');
}
\`\`\``,
        versionScope: 'Node 22, TypeScript 5.7, Docker 25',
      };
    },
  },

  {
    id: 'python-keyerror',
    weight: 3,
    tags: ['python', 'data-loss', 'backend', 'configuration'],
    errorCode: 'KeyError',
    build(c) {
      return {
        title: `KeyError: '${c.claim}' raised by ${c.module} when a record is missing the field`,
        symptom: `A nightly job fails partway through with a KeyError on a field that exists in almost every record. The failing record is always the one written by an older version of the producer.`,
        errorSignature: `Traceback (most recent call last):
  File "/app/${c.module}/run.py", line ${randInt(40, 200)}, in run
    payload[${c.claim}]
  File "/app/${c.module}/run.py", line ${randInt(40, 200)}, in run
    record = transform(record)
KeyError: '${c.claim}'`,
        rootCause: `The producer was changed to write the field under a new name, and the consumer was never updated. The older records in the topic still use the old name, so the job only fails when it reaches one of them, which is why it looks intermittent.`,
        solutionMd: `Read the field defensively while the two versions overlap, and log which shape arrived so the fallback does not hide the problem forever:

\`\`\`python
def extract_amount(record: dict) -> float:
    if "net_amount" in record:
        return float(record["net_amount"])
    if "amount" in record:
        return float(record["amount"])
    raise MissingFieldError(record.get("id"), ["net_amount", "amount"])
\`\`\`

Fail loudly rather than silently defaulting to zero: a silent zero becomes a wrong ledger entry three days later:

\`\`\`python
class MissingFieldError(ValueError):
    def __init__(self, record_id, candidates):
        super().__init__(f"record {record_id} has none of {candidates}")
        self.record_id = record_id
\`\`\`

Then make the fallback loud enough to be acted on:

\`\`\`python
import logging
log = logging.getLogger(__name__)

def extract_amount(record: dict) -> float:
    if "net_amount" in record:
        return float(record["net_amount"])
    if "amount" in record:
        log.warning("legacy record shape for %s", record.get("id"))
        return float(record["amount"])
    raise MissingFieldError(record.get("id"), ["net_amount", "amount"])
\`\`\``,
        versionScope: 'Python 3.12, Postgres 15',
      };
    },
  },

  {
    id: 'python-module-not-found',
    weight: 2,
    tags: ['python', 'build-failure', 'ci-cd', 'deployment'],
    errorCode: 'ModuleNotFoundError',
    build(c) {
      return {
        title: `ModuleNotFoundError: No module named '${c.module}' in the ${c.service} container image`,
        symptom: `The image builds and the tests pass, but the container exits at start-up with a ModuleNotFoundError for a module that exists in the repository.`,
        errorSignature: `Traceback (most recent call last):
  File "/app/run.py", line ${randInt(10, 60)}, in <module>
    from ${c.module} import pipeline
ModuleNotFoundError: No module named '${c.module}'`,
        rootCause: `The package was installed into the virtual environment used at build time, but the runtime image copies only the source tree and reinstalls from a \`requirements.txt\` that was never regenerated. The module is genuinely absent from the image.`,
        solutionMd: `Confirm what is actually inside the image:

\`\`\`bash
docker run --rm ${c.service}:latest python -c "import ${c.module}"
docker run --rm ${c.service}:latest pip list | grep -i $(echo ${c.module} | cut -d_ -f1)
\`\`\`

The durable fix is to install the package itself, not its contents:

\`\`\`dockerfile
WORKDIR /app
COPY pyproject.toml ./
RUN pip install --no-cache-dir .
COPY . .
\`\`\`

And regenerate the lock file in the same build step that installs it, so the two can never drift:

\`\`\`yaml
build:
  script:
    - pip install --upgrade pip
    - pip install -e ".[dev]"
    - pip freeze > requirements.lock
  artifacts:
    paths: [requirements.lock]
\`\`\``,
        versionScope: 'Python 3.12, Docker 25',
      };
    },
  },

  {
    id: 'gradle-dependency-conflict',
    weight: 2,
    tags: ['gradle', 'java', 'dependency-conflict', 'build-failure', 'ci-cd'],
    errorCode: null,
    build(c) {
      return {
        title: `Gradle build fails with "Could not resolve ${c.module}" after a transitive dependency bumped its major version`,
        symptom: `The build fails at dependency resolution with no source change in the repository. It passes on one machine and fails on the CI runner, and it started failing on a Tuesday afternoon.`,
        errorSignature: `FAILURE: Build failed with an exception.

* What went wrong:
Could not resolve all files for configuration ':compileClasspath'.
> Could not find ${c.module}:2.0.0.
  Searched in the following locations:
    https://repo.maven.apache.org/maven2/${c.module}/2.0.0/${c.module}-2.0.0.pom
  Required by:
    project :${c.service}

BUILD FAILED in 12s`,
        rootCause: `A transitive dependency resolved to a newer major version, which moved the artefact to a different coordinate. The build was relying on a dynamic version range, so the resolution changed without any commit.`,
        solutionMd: `Pin the version and stop resolving ranges at build time:

\`\`\`groovy
dependencies {
    implementation '${c.module}:2.0.0'
    // A range resolves to a different artefact the moment upstream publishes.
    implementation platform('org.springframework.boot:spring-boot-dependencies:3.2.5')
}

configurations.all {
    resolutionStrategy {
        failOnVersionConflict()
        eachDependency { details ->
            if (details.requested.group == '${c.module}') {
                details.useVersion '2.0.0'
            }
        }
    }
}
\`\`\`

Add a dependency lock so a resolution change fails the build instead of silently changing it:

\`\`\`bash
./gradlew dependencies --write-locks
./gradlew build
\`\`\`

\`\`\`groovy
dependencyLocking {
    lockAllConfigurations()
}
\`\`\``,
        versionScope: 'Gradle 8.10, Java 21',
      };
    },
  },

  {
    id: 'docker-image-pull',
    weight: 2,
    tags: ['docker', 'kubernetes', 'deployment', 'ci-cd', 'containerisation'],
    errorCode: null,
    build(c) {
      return {
        title: `ImagePullBackOff on ${c.service} after the registry credentials rotated`,
        symptom: `The deployment rolls out and every new pod sits in ImagePullBackOff. The image itself is fine: the same tag pulls by hand from a machine with a fresh login.`,
        errorSignature: `Warning Failed to pull image "${c.service}:latest": rpc error: code = Unknown desc = failed to pull and unpack image: failed to resolve reference: unexpected status from HEAD request to registry: 401 Unauthorized
Failed to pull image "${c.service}:latest": ErrImagePull
Back-off pulling image "${c.service}:latest"`,
        rootCause: `The registry password in the pull secret had expired. Kubernetes retries the pull with the same credentials and the same result, so the pod stays in ImagePullBackOff indefinitely.`,
        solutionMd: `Confirm the failure is credentials and not the network:

\`\`\`bash
kubectl describe pod ${c.service}-6f9d | grep -A5 'Failed to pull'
kubectl get secret regcred -o jsonpath='{.data.\\.dockerconfigjson}' | base64 -d | jq '.auths | keys'
\`\`\`

Refresh the pull secret:

\`\`\`bash
kubectl create secret docker-registry regcred \\
  --docker-server=registry.internal \\
  --docker-username="$REGISTRY_USER" \\
  --docker-password="$REGISTRY_TOKEN" \\
  --dry-run=client -o yaml | kubectl apply -f -
\`\`\`

Roll the pods so they pick up the new secret:

\`\`\`bash
kubectl rollout restart deployment/${c.service}
kubectl rollout status deployment/${c.service}
\`\`\``,
        versionScope: 'Kubernetes 1.29, Docker 25',
      };
    },
  },

  {
    id: 'cors-preflight',
    weight: 2,
    tags: ['react', 'nginx', 'security', 'networking', 'frontend'],
    errorCode: null,
    build(c) {
      return {
        title: `CORS preflight fails for ${c.component} requests to ${c.host}`,
        symptom: `Simple GET requests work. Anything with a JSON body or a custom header fails with "has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present".`,
        errorSignature: `Access to XMLHttpRequest at 'https://${c.host}/api/v1/${c.topic}' from origin 'https://app.iqz.test' has been blocked by CORS policy: Response to preflight request doesn't pass access control check: No 'Access-Control-Allow-Origin' header is present on the requested resource.`,
        rootCause: `The preflight \`OPTIONS\` request was handled by the controller rather than by the CORS filter, so it fell through to the authentication filter and returned 401 without the CORS headers.`,
        solutionMd: `The preflight must not require a token. Handle \`OPTIONS\` before authentication, and echo the origin rather than hard-coding one:

\`\`\`java
@Bean
public CorsConfigurationSource corsConfigurationSource() {
    CorsConfiguration config = new CorsConfiguration();
    config.setAllowedOriginPatterns(List.of("https://*.iqz.test"));
    config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
    config.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-Request-Id"));
    config.setMaxAge(Duration.ofHours(1));

    UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
    source.registerCorsConfiguration("/api/**", config);
    return source;
}
\`\`\`

Make sure the filter chain allows the preflight through unauthenticated:

\`\`\`java
http.authorizeHttpRequests(auth -> auth
        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
        .anyRequest().authenticated())
    .cors(cors -> cors.configurationSource(corsConfigurationSource()));
\`\`\`

And terminate it at the edge as a backstop, so a new service cannot reintroduce it:

\`\`\`nginx
location /api/ {
    if ($request_method = OPTIONS) {
        add_header Access-Control-Allow-Origin  $http_origin;
        add_header Access-Control-Allow-Methods "GET, POST, PUT, PATCH, DELETE, OPTIONS";
        add_header Access-Control-Allow-Headers "Authorization, Content-Type, X-Request-Id";
        add_header Access-Control-Max-Age 3600;
        return 204;
    }
    proxy_pass http://app;
}
\`\`\``,
        versionScope: 'Spring Boot 3.2.x, nginx 1.25, React 18.3',
      };
    },
  },

  {
    id: 'jwt-expired-audience',
    weight: 2,
    tags: ['spring-security', 'spring-boot', 'security', 'backend'],
    errorCode: 'JwtExpiredException',
    build(c) {
      return {
        title: `Access token rejected as expired even though the session is still active`,
        symptom: `Users are signed out every few minutes. The token was refreshed successfully in the browser, but the API rejects the new one, and the SPA retries the refresh in a loop.`,
        errorSignature: javaTrace(
          'io.jsonwebtoken.ExpiredJwtException: JWT expired at 2026-11-24T09:14:22Z. Current time: 2026-11-24T09:14:29Z, a difference of 7 seconds. Allowed clock skew: 0 seconds.',
          [
            { className: 'io.jsonwebtoken.impl.DefaultJwtParser', method: 'parse', file: 'DefaultJwtParser.java' },
            { className: `${c.pkg}.security.JwtDecoder`, method: 'decode', file: 'JwtDecoder.java' },
          ],
        ),
        rootCause: `The API pinned the allowed clock skew to zero and the token lifetime was set to the same value as the refresh interval. Any clock difference between the issuer and the API, even a second, fails the check.`,
        solutionMd: `Allow a small skew and separate the token lifetime from the refresh interval:

\`\`\`java
@Bean
public JwtDecoder jwtDecoder(JWKSource<SecurityContext> jwkSource) {
    NimbusJwtDecoder decoder = NimbusJwtDecoder
            .withJwkSetUri("${c.host.replace('.internal', '')}:8080/realms/iqz/protocol/openid-connect/certs")
            .build();
    decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(issuer));
    return decoder;
}
\`\`\`

\`\`\`yaml
keycloak:
  access-token-lifespan: 300
  sso-session-idle-timeout: 1800
\`\`\`

On the client, the refresh has to coalesce, or a burst of 401s turns into a burst of refreshes:

\`\`\`typescript
let inFlight: Promise<string> | null = null;

export function refreshToken(): Promise<string> {
  if (!inFlight) {
    inFlight = doRefresh().finally(() => { inFlight = null; });
  }
  return inFlight;
}
\`\`\``,
        versionScope: 'Spring Boot 3.2.x, Spring Security 6.2.x, Keycloak 24',
      };
    },
  },

  {
    id: 'redis-timeout',
    weight: 2,
    tags: ['redis', 'java', 'caching', 'timeouts', 'backend'],
    errorCode: 'RedisCommandTimeoutException',
    build(c) {
      return {
        title: `Redis command timeout after the cache was moved behind an internal load balancer`,
        symptom: `Every cache read times out, but only from the application. A direct \`redis-cli\` from the same pod works, which rules out the server.`,
        errorSignature: javaTrace(
          'io.lettuce.core.RedisCommandTimeoutException: Command timed out after 3 second(s) (CLIENT COMMAND TIMEOUT) on connection',
          [
            { className: 'io.lettuce.core.AbstractRedisAsyncCommand', method: 'get', file: 'AbstractRedisAsyncCommand.java' },
            { className: `${c.pkg}.${c.service}`, method: c.method, file: `${c.service}.java` },
          ],
        ),
        rootCause: `The load balancer terminates idle client connections after 60 seconds. Lettuce uses a single long-lived connection, so the first command after an idle period is written to a socket the load balancer has already closed. The write succeeds and the response never comes back.`,
        solutionMd: `The connection is fine; it is being closed underneath the client. Enable the topology refresh so Lettuce reconnects when the server closes the connection:

\`\`\`yaml
spring:
  data:
    redis:
      host: ${c.host}
      port: ${c.port}
      timeout: 2s
      lettuce:
        pool:
          max-active: 16
          max-idle: 16
        cluster:
          refresh:
            adaptive: true
            period: 30s
\`\`\`

Or keep the connection warm so the balancer never idles it out:

\`\`\`nginx
stream {
    upstream redis {
        server ${c.host}:${c.port};
    }
    server {
        listen 6379;
        proxy_pass redis;
        proxy_timeout 350s;
    }
}
\`\`\`

For a cheap fix on the load balancer itself, raise the idle timeout above the longest expected gap between commands:

\`\`\`bash
# ELB: idle_timeout 900 while the application polls every 60s.
aws elbv2 modify-load-balancer-attributes \\
  --load-balancer-arn "$ELB_ARN" \\
  --attributes Key=idle_timeout.timeout_seconds,Value=900
\`\`\``,
        versionScope: 'Spring Boot 3.2.x, Lettuce 6.3, Redis 7.2',
      };
    },
  },

  {
    id: 'elasticsearch-mapping',
    weight: 2,
    tags: ['elasticsearch', 'java', 'database', 'configuration', 'backend'],
    errorCode: 'IllegalArgumentException',
    build(c) {
      return {
        title: `Elasticsearch rejects documents with "${c.claim}" because the mapping has no such field`,
        symptom: `Indexing fails for a subset of documents. The error names a field, but the document clearly contains it: the field is nested inside an object that was never declared.`,
        errorSignature: javaTrace(
          `java.lang.IllegalArgumentException: unknown field [${c.claim}]. Maybe you meant [total]?`,
          [
            { className: 'co.elastic.clients.elasticsearch._generated.xpack.ElasticsearchClient', method: 'index', file: 'ElasticsearchClient.java' },
            { className: `${c.pkg}.${c.service}`, method: 'index', file: `${c.service}.java` },
          ],
        ),
        rootCause: `The index was created with \`dynamic: strict\`, and the document model grew a new field. Strict dynamic mapping rejects the whole document rather than ignoring the new field, which is the intended behaviour: the alternative is silently dropping data.`,
        solutionMd: `Confirm the mapping is strict and see what the index actually accepts:

\`\`\`bash
curl -s "http://${c.host}:9200/${c.topic}/_mapping" | jq '.[].mappings.dynamic'
curl -s "http://${c.host}:9200/${c.topic}/_mapping" | jq '.[].mappings.properties | keys'
\`\`\`

Add the field to the mapping explicitly rather than loosening the whole index:

\`\`\`json
PUT /${c.topic}/_mapping
{
  "properties": {
    "${c.claim}": { "type": "keyword" },
    "total": { "type": "double" }
  }
}
\`\`\`

If the document is genuinely dynamic, map the extra fields as a flattened object so they are searchable but not indexed field by field:

\`\`\`json
PUT /${c.topic}/_mapping
{
  "properties": {
    "extra": { "type": "flattened" }
  }
}
\`\`\``,
        versionScope: 'Elasticsearch 8.13, Java Client 8.13',
      };
    },
  },

  {
    id: 'flyway-checksum-mismatch',
    weight: 2,
    tags: ['flyway', 'postgresql', 'migration', 'build-failure', 'ci-cd'],
    errorCode: 'FlywayException',
    build(c) {
      return {
        title: `Flyway checksum mismatch on V${randInt(3, 40)}__${c.module}.sql after the migration file was edited`,
        symptom: `The application refuses to start with a validation error. The migration was edited after it had already run in the shared environment: a rename plus a small change, committed as one.`,
        errorSignature: `org.flywaydb.core.api.exception.FlywayValidateException: Validate failed: Migrations have failed validation
Detected failed migration to version 12.3 (${c.module})
Reason: Checksum of migration V12__${c.module}.sql changed from 1234567890 to 987654321`,
        rootCause: `An applied migration file was edited. Flyway stores the checksum of every applied migration and refuses to continue when it changes, because it cannot tell whether the change was harmless or destructive.`,
        solutionMd: `The rule is that an applied migration is immutable. If the change was harmless, repair the checksum:

\`\`\`bash
./mvnw flyway:info
./mvnw flyway:repair
\`\`\`

If the change was not harmless, undo it with a new migration instead:

\`\`\`sql
-- V${randInt(41, 60)}__revert_${c.module}_change.sql
ALTER TABLE ${c.table} DROP CONSTRAINT IF EXISTS ${c.table}_${c.claim}_check;
\`\`\`

And add a check to CI so an edited migration never reaches a shared environment:

\`\`\`yaml
flyway:
  validateMigrationNaming: true
  validateOnMigrate: true
  cleanDisabled: true
  outOfOrder: false
\`\`\`

\`\`\`bash
# Fail the pipeline when the checksum of an applied migration moved.
mvn -q flyway:validate -Dflyway.url="$DATABASE_URL" || exit 1
\`\`\``,
        versionScope: 'Flyway 10.x, Postgres 15',
      };
    },
  },

  {
    id: 'testcontainers-startup',
    weight: 2,
    tags: ['testcontainers', 'docker', 'testing', 'ci-cd', 'java'],
    errorCode: 'IllegalStateException',
    build(c) {
      return {
        title: `Testcontainers fails to start the database in CI with "Could not find a valid Docker environment"`,
        symptom: `The same test suite passes locally and fails on the CI runner, where the container never starts. The error is about Docker, not about the test.`,
        errorSignature: `java.lang.IllegalStateException: Could not find a valid Docker environment. Please see logs and check configuration
	at org.testcontainers.dockerclient.EnvironmentAndSystemPropertyClientProviderStrategy.testDockerEnvironment(EnvironmentAndSystemPropertyClientProviderStrategy.java:55)
	at org.testcontainers.containers.GenericContainer.start(GenericContainer.java:709)`,
        rootCause: `The CI runner is itself a container, so the Docker socket has to be mounted into it. Without that mount, Testcontainers finds no daemon to talk to.`,
        solutionMd: `Mount the socket and set the group so the runner process is allowed to use it:

\`\`\`yaml
services:
  docker:
    image: docker:dind
    options: --privileged
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
\`\`\`

\`\`\`yaml
jobs:
  test:
    services:
      - docker
    env:
      DOCKER_HOST: unix:///var/run/docker.sock
      TESTCONTAINERS_RYUK_DISABLED: "false"
    steps:
      - run: docker info
      - run: ./mvnw verify
\`\`\`

Pin the image so the test database does not drift under the build:

\`\`\`java
@Container
static final PostgreSQLContainer<?> POSTGRES =
    new PostgreSQLContainer<>("postgres:15.5-alpine")
        .withDatabaseName("test")
        .withUsername("test")
        .withPassword("test");
\`\`\``,
        versionScope: 'Testcontainers 1.20, Java 21, Docker 25',
      };
    },
  },

  {
    id: 'ssl-handshake',
    weight: 2,
    tags: ['ssl', 'security', 'connectivity', 'java', 'networking'],
    errorCode: 'SSLHandshakeException',
    build(c) {
      return {
        title: `SSLHandshakeException talking to ${c.host} after its certificate was renewed`,
        symptom: `Connections to the internal service fail with a handshake error, but only from some hosts and only since the certificate was replaced. The browser on a developer machine reaches it fine.`,
        errorSignature: javaTrace(
          'javax.net.ssl.SSLHandshakeException: PKIX path building failed: sun.security.provider.certpath.SunCertPathBuilderException: unable to find valid certification path to requested target',
          [
            { className: 'sun.security.ssl.SSLSocketImpl', method: 'startHandshake', file: 'SSLSocketImpl.java' },
            { className: `${c.pkg}.${c.service}`, method: 'call', file: `${c.service}.java` },
          ],
        ),
        rootCause: `The service certificate was renewed by a different internal authority. The JVM trust store still contains only the old root, and the container image was not rebuilt, so the trust store was never updated.`,
        solutionMd: `Confirm the chain the server presents and what the client trusts:

\`\`\`bash
openssl s_client -connect ${c.host}:${c.port} -showcerts </dev/null 2>/dev/null | openssl x509 -noout -issuer -subject -dates
keytool -list -keystore $JAVA_HOME/lib/security/cacerts -storepass changeit | grep -i internal
\`\`\`

Import the internal root into the trust store the container uses:

\`\`\`dockerfile
COPY certs/internal-root-ca.pem /usr/local/share/ca-certificates/
RUN update-ca-certificates -f
ENV JAVA_TOOL_OPTIONS="-Djavax.net.ssl.trustStore=/etc/ssl/certs/java/cacerts"
\`\`\`

Or point the trust store at the company bundle explicitly:

\`\`\`yaml
env:
  - name: JAVA_TOOL_OPTIONS
    value: "-Djavax.net.ssl.trustStore=/app/certs/truststore.p12 -Djavax.net.ssl.trustStorePassword=$TRUSTSTORE_PASSWORD"
\`\`\`

Add the expiry to the on-call calendar: a certificate that is about to expire is a scheduled incident, not an outage.`,
        versionScope: 'Java 21, nginx 1.25',
      };
    },
  },

  {
    id: 'disk-full-node',
    weight: 2,
    tags: ['docker', 'kubernetes', 'logging', 'infra', 'disk'],
    errorCode: 'NoSpaceLeftOnDeviceError',
    build(c) {
      return {
        title: `No space left on device on the ${c.service} node after logs filled the disk`,
        symptom: `The pod starts and then fails to write its own log lines, so the container logs are empty exactly when they are needed. The node dashboard shows the disk at 100%.`,
        errorSignature: `java.io.IOException: No space left on device
	at java.base/java.io.FileOutputStream.open0(Native Method)
	at java.base/java.io.FileOutputStream.open(FileOutputStream.java:298)
	at ch.qos.logback.core.FileAppender.safeWrite(FileAppender.java:200)`,
        rootCause: `The container log driver writes to the node filesystem and nothing rotates it. The audit log is written at full detail, and the log volume grew past the disk within a day of the last deploy.`,
        solutionMd: `Find what is eating the space:

\`\`\`bash
df -h /var/lib/docker
docker system df
sudo du -sh /var/lib/docker/containers/* | sort -h | tail -5
\`\`\`

Rotate the container logs at the node level, with both a size and a count limit:

\`\`\`json
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "50m",
    "max-file": "5"
  }
}
\`\`\`

Apply it to running containers with a daemon reload:

\`\`\`bash
sudo systemctl reload docker
\`\`\`

And cap the audit log, which is the largest single writer:

\`\`\`yaml
logging:
  file:
    max-history: 3
    max-size: 100MB
    total-size-cap: 2GB
\`\`\``,
        versionScope: 'Docker 25, Kubernetes 1.29, Logback 1.5',
      };
    },
  },

  {
    id: 'jackson-deserialization',
    weight: 2,
    tags: ['jackson', 'java', 'serialization', 'backend', 'api'],
    errorCode: 'JsonMappingException',
    build(c) {
      return {
        title: `JsonMappingException: Unrecognized field "${c.claim}" when reading the ${c.service} payload`,
        symptom: `Requests fail with a 400 even though the client is sending exactly the documented shape. The payload is a superset of what the server accepts.`,
        errorSignature: javaTrace(
          `com.fasterxml.jackson.databind.exc.UnrecognizedPropertyException: Unrecognized field "${c.claim}" (class ${c.pkg}.dto.${c.service}Request), not marked as ignorable (3 known properties: "id", "amount", "currency"])`,
          [
            { className: 'com.fasterxml.jackson.databind.exc.InvalidFormatException', method: '_createFormatException', file: 'InvalidFormatException.java' },
            { className: `${c.pkg}.${c.service}Controller`, method: 'create', file: `${c.service}Controller.java` },
          ],
        ),
        rootCause: `The server deserialises into a strict DTO, and the client started sending an extra field. Strictness is usually right, but here it turns a harmless addition into a hard failure for every caller.`,
        solutionMd: `Decide deliberately whether unknown fields are an error. Ignoring them keeps old clients working when the server gains a field:

\`\`\`java
@Bean
public ObjectMapper objectMapper() {
    return JsonMapper.builder()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .build();
}
\`\`\`

Or annotate the DTO, which scopes the leniency to one type rather than the whole application:

\`\`\`java
@JsonIgnoreProperties(ignoreUnknown = true)
public record ${c.service}Request(
        String id,
        BigDecimal amount,
        String currency,
        String ${c.claim}) {
}
\`\`\`

Whichever you choose, log the unknown field rather than dropping it silently:

\`\`\`java
@PostMapping
public ResponseEntity<Void> create(@RequestBody ${c.service}Request request) {
    log.debug("received request for {}", request.id());
    return ResponseEntity.accepted().build();
}
\`\`\``,
        versionScope: 'Spring Boot 3.2.x, Jackson 2.17',
      };
    },
  },

  {
    id: 'rabbitmq-nack',
    weight: 2,
    tags: ['rabbitmq', 'java', 'messaging', 'reliability', 'backend'],
    errorCode: 'AmqpRejectAndDontRequeueException',
    build(c) {
      return {
        title: `Messages for ${c.topic} are rejected and land on the dead-letter queue`,
        symptom: `The queue depth stays at zero and the dead-letter exchange grows. The consumer logs an error per message and moves on, so the failure is easy to miss.`,
        errorSignature: javaTrace(
          'org.springframework.amqp.AmqpRejectAndDontRequeueException: java.sql.SQLException: duplicate key value violates unique constraint "invoice_ref"',
          [
            { className: `${c.pkg}.${c.service}`, method: 'handle', file: `${c.service}.java` },
            { className: 'org.springframework.amqp.rabbit.listener.SimpleMessageListenerContainer', method: 'executeListener', file: 'SimpleMessageListenerContainer.java' },
          ],
        ),
        rootCause: `The consumer is not idempotent. A message is redelivered after a successful write but before the acknowledgement reaches the broker, and the second delivery fails the unique constraint. The requeue is disabled, so the message goes straight to the dead-letter queue instead of being retried.`,
        solutionMd: `Make the consumer idempotent: the unique constraint is already the right guard, the handler just has to treat it as success:

\`\`\`java
@RabbitListener(queues = "${c.topic}")
public void handle(InvoiceCreated event) {
    try {
        repository.save(new Invoice(event.id(), event.amount()));
    } catch (DataIntegrityViolationException e) {
        // Already processed. Treat as success so the message is acknowledged.
        log.info("invoice {} already recorded", event.id());
    }
}
\`\`\`

And let genuine failures be requeued with a delay rather than dead-lettered:

\`\`\`java
@Bean
public SimpleRabbitListenerContainerFactory rabbitListenerContainerFactory(
        ConnectionFactory connectionFactory) {
    SimpleRabbitListenerContainerFactory factory =
            new SimpleRabbitListenerContainerFactory();
    factory.setConnectionFactory(connectionFactory);
    factory.setDefaultRequeueRejected(true);
    factory.setAdviceChain(RetryInterceptorBuilder.stateless()
            .maxAttempts(3)
            .backOffOptions(1000, 2.0, 10000)
            .recoverer(new RejectAndDontRequeueRecoverer())
            .build());
    return factory;
}
\`\`\``,
        versionScope: 'Spring AMQP 3.1, RabbitMQ 3.13',
      };
    },
  },

  {
    id: 'rate-limit-429',
    weight: 2,
    tags: ['rate-limiting', 'api', 'security', 'performance', 'networking'],
    errorCode: null,
    build(c) {
      return {
        title: `429 Too Many Requests from ${c.host} after the retry logic was tightened`,
        symptom: `A single customer starts receiving 429s while the rest of the traffic is unaffected. The server's own metrics show no load problem at all.`,
        errorSignature: `HTTP/1.1 429 Too Many Requests
Retry-After: 12
X-RateLimit-Remaining: 0
X-RateLimit-Limit: 60

{"error":"rate limit exceeded for tenant acme-checkout"}`,
        rootCause: `The upstream gateway rate limits per tenant, and the retry loop in the client was retrying immediately instead of honouring \`Retry-After\`. Ten retries in a second is ten times the limit, so the client kept the tenant throttled permanently.`,
        solutionMd: `Honour the header the server sent. This is the whole fix:

\`\`\`typescript
async function request(url: string, init: RequestInit, attempt = 0): Promise<Response> {
  const response = await fetch(url, init);
  if (response.status !== 429 || attempt >= 5) {
    return response;
  }
  const retryAfter = Number(response.headers.get("Retry-After") ?? "1");
  const delay = Math.min(retryAfter * 1000, 30_000);
  await sleep(delay + Math.random() * 250);
  return request(url, init, attempt + 1);
}
\`\`\`

Add jitter so a fleet of clients does not resynchronise on the same second:

\`\`\`typescript
const delay = Math.min(retryAfter * 1000, 30_000) * (0.8 + Math.random() * 0.4);
\`\`\`

And budget the retries against the caller's own deadline, so a retry storm cannot outlive the request:

\`\`\`typescript
const deadline = Date.now() + 25_000;
while (Date.now() < deadline) { /* ... */ }
\`\`\``,
        versionScope: 'nginx 1.25, TypeScript 5.7',
      };
    },
  },

  {
    id: 'smtp-relay-denied',
    weight: 2,
    tags: ['networking', 'configuration', 'backend', 'email'],
    errorCode: 'MailSendException',
    build(c) {
      return {
        title: `SMTP relay denied for ${c.host} after the provider moved to port 587 with STARTTLS`,
        symptom: `Notification emails stopped being delivered. The application logs a 550 with "relay access denied" and the queue slowly grows.`,
        errorSignature: javaTrace(
          'org.springframework.mail.MailSendException: Failed messages: java.lang.RuntimeException: org.springframework.mail.MailSendException: 550 5.7.1 <relay@example.internal>: Relay access denied',
          [
            { className: 'org.springframework.mail.javamail.JavaMailSenderImpl', method: 'send', file: 'JavaMailSenderImpl.java' },
            { className: `${c.pkg}.${c.service}`, method: 'notify', file: `${c.service}.java` },
          ],
        ),
        rootCause: `The provider changed the submission port from 25 to 587 and now requires STARTTLS. The old configuration connected without TLS on port 25, which the provider accepted until it was disabled.`,
        solutionMd: `Point the sender at the submission port and enable STARTTLS:

\`\`\`yaml
spring:
  mail:
    host: ${c.host}
    port: 587
    username: ${'$'}{MAIL_USERNAME}
    password: ${'$'}{MAIL_PASSWORD}
    properties:
      mail.smtp.auth: true
      mail.smtp.starttls.enable: true
      mail.smtp.starttls.required: true
      mail.smtp.connectiontimeout: 5000
      mail.smtp.timeout: 10000
\`\`\`

Verify it from the container, where the network path may differ from yours:

\`\`\`bash
kubectl exec deploy/${c.service} -- sh -c 'nc -zv ${c.host} 587'
openssl s_client -starttls smtp -connect ${c.host}:587 -crlf </dev/null
\`\`\``,
        versionScope: 'Spring Boot 3.2.x, Jakarta Mail 2.0',
      };
    },
  },

  {
    id: 'pdf-render-timeout',
    weight: 2,
    tags: ['performance', 'backend', 'timeouts', 'java', 'frontend'],
    errorCode: 'SocketTimeoutException',
    build(c) {
      return {
        title: `PDF export times out after 30 seconds for documents over 200 pages`,
        symptom: `Small exports are fine. Anything past a couple of hundred pages hangs until the request times out, and the server keeps rendering a document nobody is waiting for any more.`,
        errorSignature: javaTrace(
          'java.net.SocketTimeoutException: Read timed out',
          [
            { className: 'org.apache.http.impl.execchain.RequestAbortedException', method: 'abort', file: 'RequestAbortedException.java' },
            { className: `${c.pkg}.${c.service}`, method: 'export', file: `${c.service}.java` },
          ],
        ),
        rootCause: `The renderer was synchronous inside the request thread, and the document was rendered in one pass. Long documents need more than the request timeout, and the work was thrown away when the client disconnected.`,
        solutionMd: `Render off the request thread and return a job identifier:

\`\`\`java
@PostMapping("/export")
public ResponseEntity<ExportJob> export(@RequestBody ExportRequest request) {
    ExportJob job = exportService.enqueue(request);
    return ResponseEntity.accepted()
            .body(new ExportJob(job.id(), "queued"));
}
\`\`\`

The job writes to object storage and the client polls:

\`\`\`java
@Scheduled(fixedDelay = 5000)
public void processPending() {
    exportJobRepository.findByStatus("queued")
            .forEach(job -> {
                try {
                    byte[] pdf = renderer.render(job.getRequest());
                    storage.put(job.getId() + ".pdf", pdf);
                    job.setStatus("ready");
                } catch (Exception e) {
                    job.setStatus("failed");
                    job.setError(e.getMessage());
                }
                exportJobRepository.save(job);
            });
}
\`\`\`

And give the renderer a page budget so a pathological document cannot run forever:

\`\`\`java
if (document.getPageCount() > MAX_PAGES) {
    throw new ExportTooLargeException(document.getPageCount(), MAX_PAGES);
}
\`\`\``,
        versionScope: 'Spring Boot 3.2.x, Java 21',
      };
    },
  },

  {
    id: 'transaction-timeout',
    weight: 2,
    tags: ['postgresql', 'java', 'transactions', 'performance', 'backend'],
    errorCode: 'CannotCreateTransactionException',
    build(c) {
      return {
        title: `Transaction timeout on ${c.service} when a batch writes to two databases`,
        symptom: `The batch aborts partway with a transaction timeout. Single-database batches of the same size complete. The two writes are in different databases and are not coordinated by anything.`,
        errorSignature: javaTrace(
          'org.springframework.transaction.CannotCreateTransactionException: Could not open JDBC Connection for transaction',
          [
            { className: 'org.springframework.orm.jpa.vendor.HibernateJpaDialect', method: 'beginTransaction', file: 'HibernateJpaDialect.java' },
            { className: `${c.pkg}.${c.service}`, method: 'reconcile', file: `${c.service}.java` },
          ],
        ),
        rootCause: `The batch held a transaction open on the primary for the whole of the write to the second database. When the second write was slow, the primary's idle-in-transaction timeout fired and killed the session holding the connection.`,
        solutionMd: `Do not hold a transaction across two databases. Write to the second system first, then to the primary, and make the second write idempotent so a retry is safe:

\`\`\`java
public void reconcile(Batch batch) {
    // No @Transactional here: the two writes are separate transactions.
    ledgerService.postToLedger(batch);      // idempotent, keyed on batch.id

    transactionTemplate.execute(status -> {
        primaryRepository.updateReconciled(batch.id());
        return null;
    });
}
\`\`\`

Keep each individual statement short by batching the work:

\`\`\`java
@Transactional
public void markReconciled(List<Long> ids) {
    primaryRepository.markReconciled(ids);
}
\`\`\`

\`\`\`sql
-- Make the second write safe to repeat.
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_batch_uk UNIQUE (batch_id);
\`\`\``,
        versionScope: 'Postgres 15, Spring Boot 3.2.x',
      };
    },
  },

  {
    id: 'docker-compose-network',
    weight: 2,
    tags: ['docker', 'networking', 'configuration', 'dev'],
    errorCode: null,
    build(c) {
      return {
        title: `Service cannot reach ${c.host} over the compose network from a sibling container`,
        symptom: `A service reaches its database in the compose file but not the other service, and the error is a name resolution failure rather than a refusal.`,
        errorSignature: `Error response from daemon: driver failed programming external connectivity on endpoint ${c.service}: Bind for 0.0.0.0:8080 failed: port is already allocated

Error: get http://${c.host}:${c.port}/health: dial tcp: lookup ${c.host}: no such host`,
        rootCause: `The two services were brought up separately, so they are on different compose networks, and the name only resolves within one of them. The port clash in the same log came from a leftover container holding the port.`,
        solutionMd: `Put the services on one network and check it:

\`\`\`yaml
services:
  ${c.service}:
    networks: [iqz]
    environment:
      UPSTREAM_URL: "http://${c.host}:${c.port}"
  ${c.host}:
    networks: [iqz]

networks:
  iqz:
    driver: bridge
\`\`\`

\`\`\`bash
docker network inspect iqz
docker compose exec ${c.service} getent hosts ${c.host}
docker compose ps
\`\`\`

Clear the port clash before restarting:

\`\`\`bash
docker compose down --remove-orphans
docker ps -a --filter "publish=8080" -q | xargs -r docker rm -f
\`\`\``,
        versionScope: 'Docker Compose 2.29, Docker 25',
      };
    },
  },

  {
    id: 'slow-query-orm',
    weight: 2,
    tags: ['hibernate', 'spring-data-jpa', 'postgresql', 'performance', 'database'],
    errorCode: null,
    build(c) {
      return {
        title: `N+1 selects on the ${c.table} listing page`,
        symptom: `The listing page is fast with twenty rows and slow with two hundred. The query log shows one statement for the page and one per row, which is the shape of an N+1.`,
        errorSignature: `Hibernate:
    select
        o1_0.id,
        o1_0.total
    from
        ${c.table} o1_0
    where
        o1_0.customer_id = ?

2026-11-24 09:14:22.331 DEBUG [org.hibernate.SQL] - select c1_0.id,c1_0.name from customers c1_0 where c1_0.id=?
2026-11-24 09:14:22.334 DEBUG [org.hibernate.SQL] - select c1_0.id,c1_0.name from customers c1_0 where c1_0.id=?
2026-11-24 09:14:22.337 DEBUG [org.hibernate.SQL] - select c1_0.id,c1_0.name from customers c1_0 where c1_0.id=?`,
        rootCause: `The entity used a lazy association and the view serialised it, so the association was fetched per row after the page had already loaded. The fix is to fetch the association in the same query.`,
        solutionMd: `Replace the derived query with a fetch join, and paginate on the joined query rather than in memory:

\`\`\`java
@Query("""
        select o from Order o
          join fetch o.customer
         where o.status = :status
         order by o.createdAt desc
        """)
Page<Order> findByStatus(@Param("status") OrderStatus status, Pageable pageable);
\`\`\`

Confirm the number of statements with the statistics:

\`\`\`yaml
spring:
  jpa:
    properties:
      hibernate:
        generate_statistics: true
\`\`\`

\`\`\`text
Sessions opened: 1
Statements executed: 4
\`\`\`

Two statements for a page is the target. If it is still one per row, the association is being touched outside the query, usually in a serializer.`,
        versionScope: 'Spring Boot 3.2.x, Hibernate 6.4, Postgres 15',
      };
    },
  },

  {
    id: 'gitlab-ci-timeout',
    weight: 2,
    tags: ['gitlab', 'ci-cd', 'build-failure', 'testing'],
    errorCode: null,
    build(c) {
      return {
        title: `GitLab pipeline hits the job timeout during the integration test stage`,
        symptom: `The pipeline passes locally and times out on the runner at the same stage every time. The log ends without a failure message, which is what a timeout looks like.`,
        errorSignature: `ERROR: Job failed: execution took longer than 1h0m0s seconds
ERROR: Runner GitlabRunner-xyz assigned to project failed with status 124
ERROR: Failed to execute the script: exited with status 124`,
        rootCause: `The integration stage started the whole stack with \`docker compose up\` and never stopped it, so the runner ran out of disk between jobs and the container start-up blocked. The previous job on the same runner had left the containers running.`,
        solutionMd: `Make the teardown unconditional, even when the job fails:

\`\`\`yaml
integration:
  stage: test
  timeout: 30m
  script:
    - docker compose -f docker-compose.test.yml up -d
    - ./mvnw verify -Pintegration
  after_script:
    - docker compose -f docker-compose.test.yml logs --no-color
    - docker compose -f docker-compose.test.yml down -v --remove-orphans
  artifacts:
    when: always
    paths: [target/surefire-reports/]
\`\`\`

Keep the container health check explicit so the job waits for readiness rather than sleeping:

\`\`\`yaml
services:
  - name: postgres:15.5-alpine
    alias: postgres
\`\`\`

\`\`\`bash
until docker compose exec -T postgres pg_isready -U test; do sleep 1; done
\`\`\``,
        versionScope: 'GitLab CI 17, Docker 25',
      };
    },
  },

  {
    id: 'websocket-disconnect',
    weight: 2,
    tags: ['nodejs', 'typescript', 'networking', 'api', 'frontend'],
    errorCode: 'WebSocketException',
    build(c) {
      return {
        title: `WebSocket connections drop every 60 seconds behind the ingress`,
        symptom: `The live dashboard reconnects on a loop, roughly once a minute. The browser console shows a clean close code 1006 with no error.`,
        errorSignature: `org.springframework.web.socket.WebSocketException: The WebSocket handshake was not successful
Received status code 101
Upgrade: websocket
Connection: Upgrade

Error: socket hang up
    at WebSocket.onClose (/app/node_modules/ws/lib/websocket.js:444:18)`,
        rootCause: `The ingress closes idle connections after 60 seconds, and the server sends no pings. Any client that is quiet for longer than the timeout is disconnected without either side noticing until the next message.`,
        solutionMd: `Send a ping from the server on an interval shorter than the idle timeout, and let the client answer:

\`\`\`typescript
const server = new WebSocketServer({ server, path: "/ws" });

const heartbeat = setInterval(() => {
  for (const client of server.clients) {
    if (client.readyState === client.OPEN) {
      client.ping();
    }
  }
}, 25_000);

server.on("close", () => clearInterval(heartbeat));
\`\`\`

Terminate the connection when a ping goes unanswered, so a half-open socket is not left around:

\`\`\`typescript
server.on("connection", (socket) => {
  socket.isAlive = true;
  socket.on("pong", () => { socket.isAlive = true; });
});

const heartbeat = setInterval(() => {
  for (const client of server.clients) {
    if (client.isAlive === false) {
      client.terminate();
      continue;
    }
    client.isAlive = false;
    client.ping();
  }
}, 25_000);
\`\`\``,
        versionScope: 'Node 22, ws 8.18, Kubernetes 1.29',
      };
    },
  },

  {
    id: 'log-rotation-failure',
    weight: 2,
    tags: ['logging', 'observability', 'configuration', 'backend'],
    errorCode: 'IllegalStateException',
    build(c) {
      return {
        title: `Logback fails to roll the file with "Failed to create parent directories"`,
        symptom: `After the deployment, the application logs to the console instead of the file, and the log file on the volume stops updating. The service itself is healthy.`,
        errorSignature: javaTrace(
          'ch.qos.logback.core.util.ContextUtil$FailedToStartException: Failed to create parent directories for [/var/log/${c.service}/application.log]',
          [
            { className: 'ch.qos.logback.core.rolling.RollingFileAppender', method: 'openFile', file: 'RollingFileAppender.java' },
            { className: 'ch.qos.logback.core.joran.GenericConfigurator', method: 'configure', file: 'GenericConfigurator.java' },
          ],
        ),
        rootCause: `The deployment mounted the log volume at a different path, and the directory the configuration expects no longer exists. Logback does not create it, and the failure is silent unless the startup log is read.`,
        solutionMd: `Confirm the mount and the path the configuration expects:

\`\`\`bash
kubectl exec deploy/${c.service} -- ls -la /var/log/
kubectl get deployment ${c.service} -o jsonpath='{.spec.template.spec.volumes}'
\`\`\`

Either mount where the configuration expects, or point the configuration at the mount:

\`\`\`xml
<appender name="FILE" class="ch.qos.logback.core.rolling.RollingFileAppender">
    <file>/var/log/app/${c.service}.log</file>
    <rollingPolicy class="ch.qos.logback.core.rolling.SizeAndTimeBasedRollingPolicy">
        <fileNamePattern>/var/log/app/${c.service}.%d{yyyy-MM-dd}.%i.log.gz</fileNamePattern>
        <maxFileSize>50MB</maxFileSize>
        <maxHistory>7</maxHistory>
        <totalSizeCap>1GB</totalSizeCap>
    </rollingPolicy>
</appender>
\`\`\`

Make the failure loud, so it is not discovered from a missing log file:

\`\`\`yaml
logging:
  config: "classpath:logback-spring.xml"
  level:
    root: INFO
    ch.qos.logback: WARN
\`\`\``,
        versionScope: 'Logback 1.5, Spring Boot 3.2.x',
      };
    },
  },

  {
    id: 'out-of-memory-metaspace',
    weight: 2,
    tags: ['java', 'memory-leak', 'performance', 'backend'],
    errorCode: 'OutOfMemoryError',
    build(c) {
      return {
        title: `Metaspace exhaustion after the ${c.service} hot reload added classes`,
        symptom: `The service is fine for days, then dies with an OutOfMemoryError that mentions metaspace rather than heap. The heap usage at the time of death is unremarkable.`,
        errorSignature: javaTrace(
          'java.lang.OutOfMemoryError: Metaspace',
          [
            { className: 'java.lang.ClassLoader', method: 'defineClass1', file: 'ClassLoader.java' },
            { className: 'org.springframework.context.support.ClassPathXmlApplicationContext', method: 'refreshBeanFactory', file: 'ClassPathXmlApplicationContext.java' },
          ],
        ),
        rootCause: `Each hot reload created a new class loader without discarding the old one, so every class was loaded again and the old definitions were never collected. Metaspace grows with the number of live class loaders, not with the size of the application.`,
        solutionMd: `Cap the metaspace so the failure is a bounded OutOfMemoryError rather than an unbounded one, and look at the class loader count:

\`\`\`bash
kubectl exec deploy/${c.service} -- jcmd 1 GC.class_histogram | head -20
kubectl exec deploy/${c.service} -- jcmd 1 VM.metaspace
\`\`\`

\`\`\`yaml
env:
  - name: JAVA_TOOL_OPTIONS
    value: "-XX:MaxMetaspaceSize=256m -XX:+HeapDumpOnOutOfMemoryError"
\`\`\`

The real fix is to stop reloading in-process. Restart the pod on config change instead:

\`\`\`yaml
  annotations:
    checksum/config: "{{ include (print $.Template.BasePath "/configmap.yaml") . | sha256sum }}"
spec:
  template:
    metadata:
      annotations:
        checksum/config: "{{ include (print $.Template.BasePath "/configmap.yaml") . | sha256sum }}"
\`\`\``,
        versionScope: 'Java 21, Spring Boot 3.2.x',
      };
    },
  },

  {
    id: 'api-versioning',
    weight: 2,
    tags: ['api', 'backend', 'configuration', 'networking'],
    errorCode: null,
    build(c) {
      return {
        title: `Client still calling the v1 ${c.topic} endpoint after the route was moved to v2`,
        symptom: `404s for one integration only. The mobile clients are on v2 and are fine; the partner integration was never migrated.`,
        errorSignature: `HTTP/1.1 404 Not Found
Content-Type: application/json

{"timestamp":"2026-11-24T09:14:22.301Z","status":404,"error":"Not Found","path":"/api/v1/${c.topic}"}`,
        rootCause: `The v1 route was deleted when v2 shipped, rather than deprecated. The route was used by one partner integration that nobody owned, so the migration never got scheduled.`,
        solutionMd: `Deprecate before deleting, and make the deprecation visible to the caller:

\`\`\`java
@RestController
@RequestMapping("/api/v1/${c.topic}")
@Deprecated(since = "2.4", forRemoval = true)
public class Legacy${c.service}Controller {

    @GetMapping
    public ResponseEntity<List<Item>> list() {
        return ResponseEntity.ok()
                .header("Deprecation", "true")
                .header("Sunset", "Wed, 31 Dec 2026 23:59:59 GMT")
                .header("Link", "</api/v2/${c.topic}>; rel=\\"successor-version\\"")
                .body(service.list());
    }
}
\`\`\`

Count the traffic on the old route so the removal is scheduled from data:

\`\`\`sql
CREATE TABLE api_route_usage (
    route      text PRIMARY KEY,
    call_count bigint NOT NULL DEFAULT 0,
    last_seen  timestamptz NOT NULL DEFAULT now()
);
\`\`\`

\`\`\`sql
INSERT INTO api_route_usage (route, call_count)
VALUES ('GET /api/v1/${c.topic}', 1)
ON CONFLICT (route)
DO UPDATE SET call_count = api_route_usage.call_count + 1, last_seen = now();
\`\`\``,
        versionScope: 'Spring Boot 3.2.x, nginx 1.25',
      };
    },
  },

  {
    id: 'timezone-mismatch',
    weight: 2,
    tags: ['postgresql', 'java', 'date', 'data-loss', 'backend'],
    errorCode: null,
    build(c) {
      return {
        title: `Reports are off by one day for events near midnight`,
        symptom: `A daily report shows the wrong day for a handful of events, always the ones close to midnight. The events are stored in UTC and the report groups by local date.`,
        errorSignature: `org.postgresql.util.PSQLException: ERROR: date/time field value out of range: "2026-11-24 00:30:00+05:30"

2026-11-24T09:14:22.331 WARN  [${c.service}] - day boundary shift detected for 17 events, grouping by UTC date instead of local date`,
        rootCause: `The JVM and the database disagreed about the zone. The JVM ran with the machine's local zone, the database session ran with UTC, and the grouping expression was evaluated in the session zone.`,
        solutionMd: `Pin the zone on both sides and group explicitly in the zone the business means:

\`\`\`sql
SELECT date_trunc('day', created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata') AS day,
       count(*)
  FROM ${c.table}
 WHERE created_at >= now() - interval '30 days'
 GROUP BY 1
 ORDER BY 1;
\`\`\`

Make the application explicit rather than inheriting the machine's zone:

\`\`\`yaml
spring:
  jackson:
    time-zone: UTC
  jpa:
    properties:
      hibernate:
        jdbc:
          time_zone: UTC
\`\`\`

\`\`\`java
@PostConstruct
void pinTheZone() {
    TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
}
\`\`\`

And store the business zone alongside the timestamp, because the business day is a property of the business, not of the server.`,
        versionScope: 'Postgres 15, Java 21',
      };
    },
  },
];

// ---------------------------------------------------------------------------
// Insert helpers
// ---------------------------------------------------------------------------

async function insertMany(client, table, columns, rows, chunkSize = 250) {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const values = [];
    const params = [];

    for (const row of slice) {
      const placeholders = columns.map((column) => {
        params.push(row[column]);
        return `$${params.length}`;
      });
      values.push(`(${placeholders.join(', ')})`);
    }

    await client.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values.join(', ')}`,
      params,
    );
  }
}

async function insertManyIgnore(client, table, columns, rows, chunkSize = 250) {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const values = [];
    const params = [];

    for (const row of slice) {
      const placeholders = columns.map((column) => {
        params.push(row[column]);
        return `$${params.length}`;
      });
      values.push(`(${placeholders.join(', ')})`);
    }

    await client.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values.join(', ')}
       ON CONFLICT DO NOTHING`,
      params,
    );
  }
}

/**
 * The `ON CONFLICT` clause for a table with a unique key.
 *
 * The unique keys on the generated tables are partial: a slug is unique
 * among the rows that are not deleted, and the index says so. Postgres
 * only uses such an index when the predicate is part of the conflict
 * target, so the predicate is part of the option rather than something
 * inferred from the table.
 *
 * The columns of the key are left out of the assignments: they are the
 * key, and they cannot be assigned from the row that collided with it.
 */
function conflictClause(onConflict, columns) {
  const targets = onConflict.target
    .replace(/[()]/g, '')
    .split(',')
    .map((column) => column.trim());

  const assignments = columns
    .filter((column) => !targets.includes(column))
    .map((column) => `${column} = EXCLUDED.${column}`)
    .join(', ');

  const predicate = onConflict.where ? ` WHERE ${onConflict.where}` : '';

  return ` ON CONFLICT (${onConflict.target})${predicate} DO UPDATE SET ${assignments}`;
}

async function insertManyReturning(
  client,
  table,
  columns,
  rows,
  returning,
  { chunkSize = 200, onConflict = null } = {},
) {
  const out = [];
  const conflict = onConflict ? conflictClause(onConflict, columns) : '';

  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const values = [];
    const params = [];

    for (const row of slice) {
      const placeholders = columns.map((column) => {
        params.push(row[column]);
        return `$${params.length}`;
      });
      values.push(`(${placeholders.join(', ')})`);
    }

    const result = await client.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values.join(', ')}${conflict} RETURNING ${returning}`,
      params,
    );
    out.push(...result.rows.map((r) => r[returning]));
  }
  return out;
}

// ---------------------------------------------------------------------------
// The seed
// ---------------------------------------------------------------------------

async function reset(client) {
  console.log('Removing previously generated data…');

  // Order matters: rows that reference the perf users have to go first.
  await client.query(`DELETE FROM articles WHERE slug LIKE '${PREFIX}%'`);

  /**
   * The audit rows of the generated users go through the function, not
   * through a plain `DELETE`.
   *
   * The audit log is append-only: the application role cannot delete a
   * row of it, and the superuser this script connects as is the one role
   * the trigger lets through. A script that removes audit rows by the
   * back door is a script that can be pointed at a real environment, so
   * the removal goes through `app_purge_audit_log_for_subject_prefix`,
   * which is the one sanctioned way to take a fixture's rows away, and
   * which reports how many it took so that the removal is on the record.
   */
  const purged = await client.query(
    'SELECT app_purge_audit_log_for_subject_prefix($1) AS removed',
    [PREFIX],
  );
  console.log(`  removed ${purged.rows[0]?.removed ?? 0} audit row(s) of the generated users`);

  await client.query(
    `DELETE FROM tags WHERE created_by IN (SELECT id FROM users WHERE keycloak_sub LIKE '${PREFIX}%')`,
  );
  await client.query(`DELETE FROM projects WHERE slug LIKE '${PREFIX}%'`);
  await client.query(`DELETE FROM clients WHERE slug LIKE '${PREFIX}%'`);
  await client.query(`DELETE FROM search_queries WHERE filters->>'seed' = 'perf'`);
  await client.query(`DELETE FROM users WHERE keycloak_sub LIKE '${PREFIX}%'`);
}

async function seed() {
  const started = Date.now();
  console.log('Seeding performance data…');
  console.log(
    `  articles=${CONFIG.articles} comments=${CONFIG.comments} searches=${CONFIG.searches} seed=${CONFIG.seed}`,
  );

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    if (CONFIG.reset) {
      await reset(client);
    } else {
      /**
       * The audit rows of a previous run are taken away the same way the
       * full reset takes them away.
       *
       * The audit log is append-only, and the removal goes through the one
       * function the trigger allows rather than through a plain DELETE,
       * which is what reset() does and what keeps this script from being
       * a back door into the log.
       */
      const purged = await client.query(
        'SELECT app_purge_audit_log_for_subject_prefix($1) AS removed',
        [PREFIX],
      );
      console.log(
        `  removed ${purged.rows[0]?.removed ?? 0} audit row(s) of the generated users`,
      );
    }

    // --- users ------------------------------------------------------------
    // One admin to own the generated tags, then a spread of developers to
    // author, verify and comment.
    const perfUsers = [];
    const adminId = await insertManyReturning(
      client,
      'users',
      ['keycloak_sub', 'email', 'display_name', 'role', 'identity_role'],
      [
        {
          keycloak_sub: `${PREFIX}admin`,
          email: `${PREFIX}admin@iqz.local`,
          display_name: 'Perf Admin',
          role: 'admin',
          identity_role: 'admin',
        },
      ],
      'id',
      // The generated users are reused rather than duplicated, so a run
      // that keeps what was there before does not fail on their key.
      { onConflict: { target: 'keycloak_sub' } },
    );
    perfUsers.push({ id: adminId[0], role: 'admin' });

    const FIRST_NAMES = [
      'Amara', 'Ravi', 'Sofia', 'Tomas', 'Leila', 'Jonas', 'Mei', 'Andres',
      'Priya', 'Kwame', 'Hana', 'Yusuf', 'Nadia', 'Petra', 'Diego', 'Ingrid',
      'Omar', 'Chiara', 'Tobias', 'Aisha',
    ];
    const LAST_NAMES = [
      'Nair', 'Kowalski', 'Bianchi', 'Okafor', 'Haddad', 'Lindqvist',
      'Moreau', 'Vasquez', 'Petrov', 'Silva', 'Fischer', 'Rossi',
    ];
    const ROLES = ['developer', 'developer', 'developer', 'developer', 'editor', 'viewer'];

    const userRows = [];
    for (let i = 0; i < 24; i++) {
      const first = FIRST_NAMES[i % FIRST_NAMES.length];
      const last = LAST_NAMES[(i * 7) % LAST_NAMES.length];
      const role = i < 2 ? 'editor' : i === 23 ? 'admin' : ROLES[i % ROLES.length];
      userRows.push({
        keycloak_sub: `${PREFIX}user-${i}`,
        email: `${PREFIX}${first.toLowerCase()}.${last.toLowerCase()}${i}@iqz.local`,
        display_name: `${first} ${last}`,
        role,
        identity_role: role,
      });
    }

    const userIds = await insertManyReturning(
      client,
      'users',
      ['keycloak_sub', 'email', 'display_name', 'role', 'identity_role'],
      userRows,
      'id',
      { onConflict: { target: 'keycloak_sub' } },
    );

    userIds.forEach((id, index) => {
      perfUsers.push({ id, role: userRows[index].role });
    });

    // --- clients and projects --------------------------------------------
    // Clients and projects that already exist are reused rather than
    // duplicated, otherwise the Browse page lists two "Acme Corporation"
    // entries and the attribution stops meaning anything.
    const existingClients = await client.query('SELECT id, slug FROM clients');
    const existingClientIds = new Map(existingClients.rows.map((r) => [r.slug, r.id]));

    // Keyed by the logical client slug, whatever the stored slug ended up
    // being, reused or newly created.
    const clientIdBySlug = new Map();
    const newClientRows = [];

    for (const c of CLIENTS) {
      if (existingClientIds.has(c.slug)) {
        clientIdBySlug.set(c.slug, existingClientIds.get(c.slug));
        continue;
      }
      newClientRows.push({
        slug: `${PREFIX}${c.slug}`,
        name: c.name,
        description: c.description,
      });
    }

    const newClientIds = await insertManyReturning(
      client,
      'clients',
      ['slug', 'name', 'description'],
      newClientRows,
      'id',
      { onConflict: { target: 'slug', where: 'deleted_at IS NULL' } },
    );

    newClientRows.forEach((row, index) => {
      const logical = row.slug.replace(PREFIX, '');
      clientIdBySlug.set(logical, newClientIds[index]);
    });

    const existingProjects = await client.query('SELECT id, client_id, slug FROM projects');
    const projectIdByKey = new Map(
      existingProjects.rows.map((r) => [`${r.client_id}:${r.slug}`, r.id]),
    );

    const newProjectRows = [];
    const projectPlan = [];

    for (const p of PROJECTS) {
      const clientId = clientIdBySlug.get(p.client);
      const key = `${clientId}:${p.slug}`;

      if (projectIdByKey.has(key)) {
        projectPlan.push({ project: p, clientId, id: projectIdByKey.get(key) });
        continue;
      }

      newProjectRows.push({
        client_id: clientId,
        slug: `${PREFIX}${p.slug}`,
        name: p.name,
        description: `${p.name}: ${p.stack.join(', ')}`,
        repo_url: `https://gitlab.internal/${p.client}/${p.slug}.git`,
        tech_stack: p.stack,
        status: 'active',
      });
      projectPlan.push({ project: p, clientId, id: null });
    }

    const newProjectIds = await insertManyReturning(
      client,
      'projects',
      ['client_id', 'slug', 'name', 'description', 'repo_url', 'tech_stack', 'status'],
      newProjectRows,
      'id',
      { onConflict: { target: 'client_id, slug', where: 'deleted_at IS NULL' } },
    );

    newProjectRows.forEach((row, index) => {
      const plan = projectPlan.find(
        (p) =>
          p.id === null &&
          p.clientId === row.client_id &&
          p.project.slug === row.slug.replace(PREFIX, ''),
      );
      if (plan) plan.id = newProjectIds[index];
    });

    // The signed-in developer needs to see the clients, otherwise the Browse
    // page shows nothing: the clients are visible only with a grant.
    const allClientIds = [...clientIdBySlug.values()];
    const grantRows = [];
    for (const user of perfUsers) {
      for (const clientId of allClientIds) {
        if (chance(0.35)) {
          grantRows.push({ user_id: user.id, client_id: clientId, source: 'manual' });
        }
      }
    }

    // And so does the real dev account, so the browser session shows it all.
    const devUser = await client.query(
      `SELECT id FROM users WHERE email = 'dev@iqz.test'`,
    );
    if (devUser.rows.length > 0) {
      for (const clientId of allClientIds) {
        grantRows.push({
          user_id: devUser.rows[0].id,
          client_id: clientId,
          source: 'manual',
        });
      }
    }

    await insertManyIgnore(
      client,
      'user_client_access',
      ['user_id', 'client_id', 'source'],
      grantRows,
    );

    // --- tags -------------------------------------------------------------
    // Tags are shared with whatever the database already holds: the
    // hand-written seed has its own taxonomy, and duplicating it would
    // make the tag filter offer two of everything. Tags that already exist
    // are reused; tags that do not are created and marked by their creator,
    // so a reset removes exactly the ones this script added.
    const desiredTags = new Map();

    const addTag = (slug, kind, canonical, displayName) => {
      if (desiredTags.has(slug)) return;
      desiredTags.set(slug, {
        slug,
        display_name:
          displayName ??
          slug
            .split('-')
            .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
            .join(' '),
        kind,
        is_canonical: canonical,
        created_by: adminId[0],
      });
    };

    TECHS.forEach((t) => addTag(t, 'technology', true));
    CATEGORIES.forEach((c) => addTag(c, 'category', true));
    ENVIRONMENTS.forEach((e) => addTag(e, 'environment', true));
    LAYERS.forEach((l) => addTag(l, 'layer', true));
    FREEFORM_TAGS.forEach((f) => addTag(f, 'freeform', false));

    // Error codes keep their proper casing: `NullPointerException`, not
    // `Nullpointerexception`.
    const errorCodes = [...new Set(ARCHETYPES.map((a) => a.errorCode).filter(Boolean))];
    errorCodes.forEach((code) => addTag(slugify(code), 'error_code', true, code));

    const existingTags = await client.query('SELECT id, slug FROM tags');
    const tagIdBySlug = new Map(existingTags.rows.map((r) => [r.slug, r.id]));

    const tagRows = [];
    for (const tag of desiredTags.values()) {
      if (tagIdBySlug.has(tag.slug)) continue;
      tagRows.push(tag);
    }

    const newTagIds = await insertManyReturning(
      client,
      'tags',
      ['slug', 'display_name', 'kind', 'is_canonical', 'created_by'],
      tagRows,
      'id',
      { onConflict: { target: 'slug', where: 'deleted_at IS NULL' } },
    );

    tagRows.forEach((row, index) => tagIdBySlug.set(row.slug, newTagIds[index]));

    // --- articles ---------------------------------------------------------
    const articleRows = [];
    const articleTags = [];
    const articlePlan = [];

    for (let i = 0; i < CONFIG.articles; i++) {
      // Weighted archetype choice: a few problems dominate the corpus, the
      // way a real knowledge base does.
      const totalWeight = ARCHETYPES.reduce((sum, a) => sum + a.weight, 0);
      let roll = rand() * totalWeight;
      let archetype = ARCHETYPES[0];
      for (const candidate of ARCHETYPES) {
        roll -= candidate.weight;
        if (roll <= 0) {
          archetype = candidate;
          break;
        }
      }

      const project = projectPlan[randInt(0, projectPlan.length - 1)];
      const pkg = pick(JAVA_PACKAGES);
      const service = pick(JAVA_SERVICES);
      const method = pick(JAVA_METHODS);
      const table = pick(TABLES);
      const table2 = pick(TABLES.filter((t) => t !== table));
      const host = pick(HOSTS);
      const component = pick(JS_COMPONENTS);
      const module = pick(PY_MODULES);
      const topic = pick(['orders', 'payments', 'shipments', 'claims', 'devices', 'routes']);

      const content = archetype.build({
        pkg,
        service,
        method,
        table,
        table2,
        host,
        port: randInt(3000, 9500),
        component,
        module,
        topic,
        claim: pick([
          'scopes', 'tenant', 'currency', 'region', 'channel', 'actor',
          'correlationId', 'idempotencyKey', 'effectiveDate', 'segment',
        ]),
      });

      // Status mix: mostly published, some drafts and outdated entries.
      const statusRoll = rand();
      const status =
        statusRoll < 0.88
          ? 'published'
          : statusRoll < 0.94
            ? 'draft'
            : statusRoll < 0.98
              ? 'outdated'
              : 'archived';

      // Classification mix. `secret` content is excluded from search
      // results entirely, so it needs to exist in reasonable numbers for
      // that rule to be visible in the UI.
      const classificationRoll = rand();
      const classification =
        classificationRoll < 0.24
          ? 'general_knowledge'
          : classificationRoll < 0.68
            ? 'client_internal'
            : classificationRoll < 0.93
              ? 'client_confidential'
              : 'secret';

      // Attribution. Cross-client articles have neither client nor project.
      const crossClient = chance(0.22);
      const clientId = crossClient ? null : project.clientId;
      const projectId = crossClient ? null : project.id;

      const created = daysAgo(randInt(1, 720));

      /**
       * The article was last touched some time after it was written.
       *
       * The window is capped at the present, because an article cannot
       * have been updated in the future. Without the cap, an article
       * written a fortnight ago could carry an "updated" date a month
       * ahead, and the page would say "updated just now" about a date
       * that had not happened yet.
       */
      const elapsedDays = Math.floor((Date.now() - created.getTime()) / 86400000);
      const updated = new Date(
        created.getTime() + randInt(0, Math.min(45, elapsedDays)) * 86400000,
      );
      const publishedAt =
        status === 'published' ? new Date(created.getTime() + randInt(0, 3) * 3600000) : null;

      const slug = `${PREFIX}${archetype.id}-${String(i).padStart(4, '0')}`;
      const author = perfUsers[randInt(1, perfUsers.length - 1)];

      const blocks = parseCodeBlocks(content.solutionMd);
      const codeText = blocks.map((b) => b.content).join('\n');
      const fingerprint = content.errorSignature
        ? computeFingerprint(content.errorSignature)
        : null;

      const row = {
        slug,
        title: content.title,
        symptom: content.symptom,
        error_signature: content.errorSignature ?? '',
        error_fingerprint: fingerprint,
        root_cause: content.rootCause,
        solution_md: content.solutionMd,
        code_text: codeText,
        classification,
        client_id: clientId,
        project_id: projectId,
        version_scope: content.versionScope ?? null,
        status,
        created_by: author.id,
        published_by: status === 'published' ? author.id : null,
        published_at: publishedAt,
        view_count: randInt(0, 480),
        created_at: created,
        updated_at: updated,
      };

      articleRows.push(row);
      articlePlan.push({ row, blocks, archetype, project, author });
    }

    /**
     * The articles of this run replace the ones a previous run generated,
     * rather than sitting beside them.
     *
     * The slugs are derived from the archetype and the index, so a second
     * run writes the same slugs and would collide with them. The rows are
     * removed first, and their children go with them: the code blocks, the
     * tags, the revisions, the verifications, the comments, the bookmarks
     * and the impressions all belong to the article, and the foreign keys
     * remove them with it.
     *
     * Only the articles this run writes are removed. Anything else the
     * previous run left is left alone, which is what `--reset=false` is
     * for.
     */
    await client.query('DELETE FROM articles WHERE slug = ANY($1::text[])', [
      articleRows.map((row) => row.slug),
    ]);

    const articleIds = await insertManyReturning(
      client,
      'articles',
      [
        'slug', 'title', 'symptom', 'error_signature', 'error_fingerprint',
        'root_cause', 'solution_md', 'code_text', 'classification', 'client_id',
        'project_id', 'version_scope', 'status', 'created_by', 'published_by',
        'published_at', 'view_count', 'created_at', 'updated_at',
      ],
      articleRows,
      'id',
    );

    // --- code blocks ------------------------------------------------------
    const codeBlockRows = [];
    articlePlan.forEach((plan, index) => {
      plan.blocks.forEach((block, position) => {
        codeBlockRows.push({
          article_id: articleIds[index],
          position,
          language: block.language,
          content: block.content,
          content_hash: block.content_hash,
        });
      });
    });
    await insertMany(
      client,
      'article_code_blocks',
      ['article_id', 'position', 'language', 'content', 'content_hash'],
      codeBlockRows,
    );

    // --- article tags -----------------------------------------------------
    // Error-code tags carry `auto_extracted`: the high-trust source.
    const articleTagRows = [];
    articlePlan.forEach((plan, index) => {
      const seen = new Set();
      const add = (slug, source) => {
        const id = tagIdBySlug.get(slug);
        if (!id || seen.has(id)) return;
        seen.add(id);
        articleTagRows.push({ article_id: articleIds[index], tag_id: id, source });
      };

      for (const tag of plan.archetype.tags) add(tag, 'author');
      add(pick(ENVIRONMENTS), 'author');
      add(pick(LAYERS), 'author');

      if (plan.archetype.errorCode) {
        add(slugify(plan.archetype.errorCode), 'auto_extracted');
      }

      if (chance(0.35)) add(pick(FREEFORM_TAGS), 'author');
      if (chance(0.12)) add(pick(TECHS), 'suggested');
    });
    await insertMany(
      client,
      'article_tags',
      ['article_id', 'tag_id', 'source'],
      articleTagRows,
    );

    // --- verifications ----------------------------------------------------
    // The fix success rate is the signal that separates a proven fix from a
    // plausible one, so the distribution matters more than the count: a
    // long tail of unverified articles, a solid block of well-confirmed
    // ones, and a few where the fix did not work.
    const verificationRows = [];
    articlePlan.forEach((plan, index) => {
      const roll = rand();
      let count;
      if (roll < 0.42) count = 0;
      else if (roll < 0.72) count = randInt(1, 4);
      else if (roll < 0.94) count = randInt(5, 12);
      else count = randInt(13, 16);

      // A good article is confirmed most of the time; a bad one is not.
      const goodArticle = count >= 5 ? chance(0.88) : chance(0.62);

      for (let v = 0; v < count; v++) {
        const outcome = goodArticle
          ? chance(0.86)
            ? 'worked'
            : chance(0.7)
              ? 'different_cause'
              : 'did_not_work'
          : chance(0.35)
            ? 'worked'
            : 'did_not_work';

        verificationRows.push({
          article_id: articleIds[index],
          created_by: perfUsers[randInt(0, perfUsers.length - 1)].id,
          outcome,
          note: outcome === 'worked' ? '' : pick([
            'Still failing on 3.2.5: the fix worked once we also raised the pool size.',
            'Did not reproduce the problem after applying this.',
            'Worked, but the symptom came back the next morning.',
            'Confirmed on a different environment.',
            'The error moved rather than disappeared.',
          ]),
          created_at: daysAgo(randInt(1, 400)),
        });
      }
    });

    // The UNIQUE (article_id, created_by) constraint means a random user can
    // collide; drop the duplicates rather than failing the insert.
    await client.query(
      `CREATE TEMP TABLE _verifications AS SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::timestamptz[])
         AS t(article_id, created_by, outcome, note, created_at)`,
      [
        verificationRows.map((r) => r.article_id),
        verificationRows.map((r) => r.created_by),
        verificationRows.map((r) => r.outcome),
        verificationRows.map((r) => r.note),
        verificationRows.map((r) => r.created_at),
      ],
    );
    await client.query(
      `INSERT INTO verifications (article_id, created_by, outcome, note, created_at)
       SELECT DISTINCT ON (article_id, created_by)
              article_id, created_by, outcome::verification_outcome, note, created_at
         FROM _verifications
        ORDER BY article_id, created_by, created_at`,
    );
    await client.query('DROP TABLE _verifications');

    // --- comments ---------------------------------------------------------
    const COMMENT_BODIES = [
      'This worked for us as well: the index was the missing piece.',
      'Note that this only applies from version 3.2.5 onwards. Earlier versions have a different query planner.',
      'We hit the same thing but the cause was a firewall rule rather than the pool size.',
      'Adding the statement timeout at the database level made the biggest difference for us.',
      'Watch out for the same pattern in the reporting service, it has the identical query.',
      'Confirmed on Postgres 15.4. The fix does not apply to 14, where the index has to be created differently.',
      'This took us three days to find. Thank you for writing it down.',
      'The rollback plan is documented in the runbook if anyone needs it.',
      'We should probably add a regression test for this. Someone want to pick it up?',
      'Small correction: the flag is `--max-pool-size`, not `--maximum-pool-size`.',
      'The cache made it look intermittent at first. After a cold start it happens every time.',
      'Fixed by the same change in the newer branch, just merged it here.',
    ];

    const commentRows = [];
    const threadedComments = [];
    for (let i = 0; i < CONFIG.comments; i++) {
      const articleIndex = randInt(0, articleIds.length - 1);
      const row = {
        article_id: articleIds[articleIndex],
        created_by: perfUsers[randInt(0, perfUsers.length - 1)].id,
        parent_id: null,
        body_md: pick(COMMENT_BODIES),
        created_at: daysAgo(randInt(1, 300)),
      };
      commentRows.push(row);
    }

    const commentIds = await insertManyReturning(
      client,
      'comments',
      ['article_id', 'created_by', 'parent_id', 'body_md', 'created_at'],
      commentRows,
      'id',
    );

    // Roughly one in six comments is a threaded reply.
    for (let i = 0; i < Math.floor(commentRows.length / 6); i++) {
      threadedComments.push({
        article_id: commentRows[randInt(0, commentRows.length - 1)].article_id,
        created_by: perfUsers[randInt(0, perfUsers.length - 1)].id,
        parent_id: commentIds[randInt(0, commentIds.length - 1)],
        body_md: pick(COMMENT_BODIES),
        created_at: daysAgo(randInt(1, 200)),
      });
    }
    await insertMany(
      client,
      'comments',
      ['article_id', 'created_by', 'parent_id', 'body_md', 'created_at'],
      threadedComments,
    );

    // --- bookmarks --------------------------------------------------------
    const bookmarkRows = [];
    const bookmarked = new Set();
    for (let i = 0; i < CONFIG.bookmarks; i++) {
      const articleId = articleIds[randInt(0, articleIds.length - 1)];
      const userId = perfUsers[randInt(0, perfUsers.length - 1)].id;
      const key = `${userId}:${articleId}`;
      if (bookmarked.has(key)) continue;
      bookmarked.add(key);
      bookmarkRows.push({
        created_by: userId,
        article_id: articleId,
        created_at: daysAgo(randInt(1, 200)),
      });
    }
    await insertMany(
      client,
      'bookmarks',
      ['created_by', 'article_id', 'created_at'],
      bookmarkRows,
    );

    // --- revisions --------------------------------------------------------
    const revisionRows = [];
    articlePlan.forEach((plan, index) => {
      if (!chance(0.3)) return;
      const revisions = randInt(1, 3);
      for (let rev = 1; rev <= revisions; rev++) {
        revisionRows.push({
          article_id: articleIds[index],
          revision: rev,
          snapshot: {
            title: plan.row.title,
            symptom: plan.row.symptom,
            root_cause: plan.row.root_cause,
            solution_md: plan.row.solution_md.slice(0, 4000),
            classification: plan.row.classification,
            status: 'draft',
          },
          edit_summary: pick([
            'Created',
            'Added the statement timeout step',
            'Clarified the root cause',
            'Corrected the pool size',
            'Added the regression test',
            'Updated for the newer version',
          ]),
          created_by: plan.author.id,
          created_at: daysAgo(randInt(1, 500)),
        });
      }
    });
    await insertMany(
      client,
      'article_revisions',
      ['article_id', 'revision', 'snapshot', 'edit_summary', 'created_by', 'created_at'],
      revisionRows,
    );

    // --- search history ---------------------------------------------------
    // Zero-result searches are the raw material for the unmet demand
    // dashboard, so a third of the history returns nothing.
    const ZERO_RESULT_QUERIES = [
      'how do i rotate the jwt signing key without downtime',
      'stripe webhook signature verification failing',
      'kubernetes pod evicted before the deployment finished',
      'why is the nightly reconciliation job running twice',
      'postgres vacuum running for six hours',
      'how to replay dead letter queue messages',
      'saml assertion is missing the email attribute',
      'can we change the order id format without breaking the api',
      'docker image builds take 40 minutes on ci',
      'how to backfill the new currency column safely',
      'ssl certificate for the internal ca expires next month',
      'gradle build cache not working between machines',
      'how do we trace a request across three services',
      'kafka consumer group keeps rebalancing after a deploy',
      'pdf export times out for large invoices',
      'redis eviction policy is deleting our session keys',
      'how to test the payment retry logic locally',
      'migrating from javax to jakarta jakarta validation',
      'npm install fails with an incompatible peer dependency',
      'how to rotate a leaked database password safely',
      'duplicate orders being created on retry',
      'flaky integration test on the checkout service',
      'how do we support two currencies in one order',
      'cron job in production runs in utc not local time',
      'log files are not being rotated on the node',
      'load balancer returns 502 only for one route',
      'how to add a new field to the invoice api without breaking clients',
      'connection pool exhausted only during the nightly batch',
      'the metrics dashboard shows a gap every hour',
      'how do we find which client caused this slow query',
      'websocket disconnects every sixty seconds',
      'how to add retry to the notification sender',
      'docker compose network cannot resolve the other service',
      'why does the build pass locally but fail on the runner',
      'how do we version the invoice export format',
      'rate limit hit by one tenant only',
      'integration test needs a real postgres how to do it',
      'timezone mismatch on daily reports',
      'how to purge old audit log rows safely',
    ];

    const SEARCH_QUERIES = [
      'connection pool timeout',
      'null pointer exception jwt claim',
      'relation does not exist migration',
      'deadlock between two transactions',
      'kafka consumer lag growing',
      '502 bad gateway nginx',
      'pod out of memory killed',
      'maximum update depth exceeded react',
      'econnrefused upstream service',
      'keyerror in the nightly job',
      'module not found in docker image',
      'could not resolve dependency gradle',
      'imagepullbackoff registry credentials',
      'cors preflight blocked',
      'jwt expired but session active',
      'redis command timeout',
      'elasticsearch unknown field',
      'flyway checksum mismatch',
      'testcontainers docker environment',
      'ssl handshake pkix path',
      'no space left on device',
      'unrecognized field in json payload',
      'messages rejected dead letter queue',
      '429 too many requests',
      'smtp relay denied',
      'pdf export timeout',
      'transaction timeout two databases',
      'docker compose cannot resolve hostname',
      'n+1 select on the listing page',
      'gitlab pipeline job timeout',
      'websocket drops every minute',
      'logback failed to create parent directories',
      'metaspace out of memory',
      'v1 endpoint removed breaking integration',
      'reports off by one day',
    ];

    const searchRows = [];
    for (let i = 0; i < CONFIG.searches; i++) {
      const zeroResult = chance(0.32);
      const isStackTrace = chance(0.12);

      let raw;
      let kind;

      if (isStackTrace) {
        const archetype = pick(ARCHETYPES);
        const plan = articlePlan.find((p) => p.archetype.id === archetype.id);
        const signature = plan?.row.error_signature ?? '';
        raw = signature
          ? `${signature}\n\tat com.example.Fallback.handler(Fallback.java:${randInt(10, 400)})`
          : 'java.lang.RuntimeException: something failed';
        kind = 'stack_trace';
      } else if (zeroResult) {
        raw = pick(ZERO_RESULT_QUERIES);
        kind = 'text';
      } else {
        raw = pick(SEARCH_QUERIES);
        kind = chance(0.15) ? 'error_code' : 'text';
      }

      // The signed-in developer owns most of the history, because the unmet
      // demand dashboard only shows that user's own zero-result searches.
      const userId =
        chance(0.55) && devUser.rows.length > 0
          ? devUser.rows[0].id
          : perfUsers[randInt(0, perfUsers.length - 1)].id;

      searchRows.push({
        created_by: userId,
        raw_query: raw.slice(0, 5000),
        normalized_query: raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 300),
        query_kind: kind,
        // The marker lets a reset find these rows again without touching
        // the searches a real person made in the browser.
        filters: { seed: 'perf' },
        result_count: zeroResult ? 0 : randInt(1, 40),
        created_at: daysAgo(randInt(0, 90)),
      });
    }

    /**
     * The searches of a previous run are removed first, so a re-run
     * replaces the history rather than adding to it. The impressions hang
     * off the searches and go with them.
     */
    await client.query(`DELETE FROM search_queries WHERE filters->>'seed' = 'perf'`);

    const searchIds = await insertManyReturning(
      client,
      'search_queries',
      ['created_by', 'raw_query', 'normalized_query', 'query_kind', 'filters', 'result_count', 'created_at'],
      searchRows,
      'id',
    );

    // --- impressions ------------------------------------------------------
    const impressionRows = [];
    searchRows.forEach((row, index) => {
      if (row.result_count === 0) return;
      const shown = Math.min(row.result_count, 20);
      // The primary key is (query_id, article_id), so one query cannot show
      // the same article twice.
      const shownForQuery = new Set();
      while (shownForQuery.size < Math.min(shown, articleIds.length)) {
        shownForQuery.add(articleIds[randInt(0, articleIds.length - 1)]);
      }

      let position = 0;
      for (const articleId of shownForQuery) {
        position += 1;
        impressionRows.push({
          query_id: searchIds[index],
          article_id: articleId,
          position,
          clicked: chance(0.18),
        });
      }
    });
    await insertMany(
      client,
      'article_impressions',
      ['query_id', 'article_id', 'position', 'clicked'],
      impressionRows,
    );

    // --- audit log --------------------------------------------------------
    const auditRows = [];
    const AUDIT_ACTIONS = [
      ['article.create', 'article'],
      ['article.update', 'article'],
      ['article.publish', 'article'],
      ['article.mark_outdated', 'article'],
      ['article.reveal', 'article'],
      ['attachment.reveal', 'attachment'],
      ['tag.merge', 'tag'],
    ];

    for (let i = 0; i < 800; i++) {
      const [action, entityType] = pick(AUDIT_ACTIONS);
      auditRows.push({
        actor_id: perfUsers[randInt(0, perfUsers.length - 1)].id,
        action,
        entity_type: entityType,
        entity_id: chance(0.8) ? articleIds[randInt(0, articleIds.length - 1)] : null,
        meta: {},
        created_at: daysAgo(randInt(0, 180)),
      });
    }
    await insertMany(
      client,
      'audit_log',
      ['actor_id', 'action', 'entity_type', 'entity_id', 'meta', 'created_at'],
      auditRows,
    );

    await client.query('COMMIT');

    // --- report -----------------------------------------------------------
    const counts = await client.query(`
      SELECT
        (SELECT count(*) FROM articles WHERE slug LIKE '${PREFIX}%')         AS articles,
        (SELECT count(*) FROM article_code_blocks WHERE article_id IN
           (SELECT id FROM articles WHERE slug LIKE '${PREFIX}%'))             AS code_blocks,
        (SELECT count(*) FROM article_tags WHERE article_id IN
           (SELECT id FROM articles WHERE slug LIKE '${PREFIX}%'))             AS article_tags,
        (SELECT count(*) FROM verifications WHERE article_id IN
           (SELECT id FROM articles WHERE slug LIKE '${PREFIX}%'))             AS verifications,
        (SELECT count(*) FROM comments WHERE article_id IN
           (SELECT id FROM articles WHERE slug LIKE '${PREFIX}%'))             AS comments,
        (SELECT count(*) FROM search_queries WHERE filters->>'seed' = 'perf')  AS search_queries,
        (SELECT count(*) FROM article_impressions ai
           WHERE ai.query_id IN (SELECT id FROM search_queries WHERE filters->>'seed' = 'perf')) AS impressions,
        (SELECT count(*) FROM tags WHERE created_by IN
           (SELECT id FROM users WHERE keycloak_sub LIKE '${PREFIX}%'))        AS new_tags
    `);

    console.log('');
    console.log('Generated:');
    console.table(counts.rows[0]);
    console.log(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    console.log('');
    // The credentials are not printed. They are development fixtures, and
    // a credential in a build log is a credential in a place nobody
    // watches.
    console.log('Sign in at http://localhost:5173 with the seeded development account.');
    console.log('The credentials are in README.md and in the realm export.');
    console.log('Browse shows every generated client; Search and Unmet demand are populated.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

seed()
  .then(() => pool.end())
  .catch((error) => {
    console.error(describeError(error));
    pool.end();
    process.exit(1);
  });
