import { displayNameFor, slugify, type DetectedTag } from '@iqz-kb/shared';
import { boundScanText, findExceptionNames } from '../../common/error-fingerprint';

/**
 * Tag detection.
 *
 * Error codes are the highest-trust tags in the system: nobody mistypes
 * `NullPointerException`, so an auto-extracted tag is more reliable than a
 * hand-typed one. Technology tags are *suggestions*. The detector knows
 * "SQLStateException" mentions SQL, but it cannot know which database.
 */

/** Oracle, SQL Server, PostgreSQL and MySQL error codes. */
const DB_ERROR_CODES = /\b(?:ORA-\d{5}|SQLSTATE\[[0-9A-Z]{5}\]|MySQL\s*#\d{4,5})\b/g;

/** HTTP status codes. */
const HTTP_STATUS = /\bHTTP\s*(\d{3})\b|\b(4\d{2}|5\d{2})\s+(?:[A-Za-z]+\s+)?(?:Error|Bad Gateway|Unauthorized|Forbidden|Not Found|Internal Server Error)\b/g;

/** Connection-level failures, which have no exception class at all. */
const CONNECTION_ERRORS =
  /\b(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|EAI_AGAIN)\b/g;

/**
 * Technology keyword map. Deliberately conservative: a false suggestion
 * wastes the author's attention.
 */
const TECHNOLOGY_KEYWORDS: Record<string, string[]> = {
  'spring-boot': ['spring boot', 'springboot', 'spring-boot-starter', 'boot autoconfig'],
  spring: ['org.springframework', 'springframework', '@autowired', 'applicationcontext'],
  java: ['java.lang', 'javax.', 'jakarta.', '.java', 'javac'],
  'spring-data-jpa': ['crudrepository', 'jparepository', '@entity', 'entitymanager'],
  hibernate: ['hibernate', 'org.hibernate', 'hbm2ddl'],
  postgresql: ['postgresql', 'postgres', 'pgjdbc', 'org.postgresql'],
  mysql: ['mysql', 'com.mysql', 'mariadb'],
  oracle: ['oracle', 'ojdbc', 'oracledriver'],
  mongodb: ['mongodb', 'mongo', 'org.mongodb'],
  redis: ['redis', 'jedis', 'lettuce'],
  kafka: ['kafka', 'org.apache.kafka', 'kafkaconsumer'],
  docker: ['dockerfile', 'docker compose', 'docker-compose'],
  kubernetes: ['kubernetes', 'kubectl', 'k8s', 'helm'],
  nginx: ['nginx', 'proxy_pass'],
  react: ['react', 'usestate', 'jsx'],
  nodejs: ['node.js', 'nodejs', 'require(', 'package.json'],
  typescript: ['typescript', 'tsconfig', 'interface '],
  python: ['traceback', 'python', 'def ', '__init__'],
  'spring-security': ['spring security', 'authenticationmanager', 'jwtfilter'],
  aws: ['amazonaws', 'aws sdk', 's3client', 'ec2client'],
  gitlab: ['gitlab', 'gitlab-ci'],
  github: ['github', 'github actions'],
};

/**
 * Detect candidate tags in a block of pasted text.
 *
 * Only the head of the text is read: see `boundScanText`. The endpoint
 * takes 100,000 characters from any signed-in user, and detection is a
 * suggestion, so a name that sits past the bound is simply not offered.
 */
export function detectTags(text: string): DetectedTag[] {
  const bounded = boundScanText(text);
  const detected = new Map<string, DetectedTag>();

  const add = (tag: DetectedTag) => {
    const key = `${tag.kind}:${tag.slug}`;
    if (!detected.has(key)) detected.set(key, tag);
  };

  // --- Error codes -------------------------------------------------------
  for (const match of bounded.matchAll(DB_ERROR_CODES)) {
    const raw = match[0].trim();
    add({
      slug: slugify(raw),
      displayName: raw,
      kind: 'error_code',
      confidence: 0.95,
      source: 'auto_extracted',
    });
  }

  // Exception names across the common stacks. Scanned rather than matched
  // with a regular expression: the expression this replaced was quadratic
  // on text that holds no exception name, and this endpoint takes 100,000
  // characters from any signed-in user.
  for (const raw of findExceptionNames(bounded)) {
    // Prefer the simple name; keep the namespace in the display name.
    const simple = raw.split('.').pop() ?? raw;
    add({
      slug: slugify(simple),
      displayName: simple,
      kind: 'error_code',
      confidence: 0.9,
      source: 'auto_extracted',
    });
  }

  for (const match of bounded.matchAll(CONNECTION_ERRORS)) {
    const raw = match[0];
    add({
      slug: slugify(raw),
      displayName: raw,
      kind: 'error_code',
      confidence: 0.85,
      source: 'auto_extracted',
    });
  }

  for (const match of bounded.matchAll(HTTP_STATUS)) {
    const code = match[1] ?? match[2];
    if (!code) continue;
    add({
      slug: `http-${code}`,
      displayName: `HTTP ${code}`,
      kind: 'error_code',
      confidence: 0.7,
      source: 'auto_extracted',
    });
  }

  // --- Technology suggestions --------------------------------------------
  const lower = bounded.toLowerCase();
  for (const [technology, keywords] of Object.entries(TECHNOLOGY_KEYWORDS)) {
    const hit = keywords.find((keyword) => lower.includes(keyword.toLowerCase()));
    if (!hit) continue;

    add({
      slug: technology,
      displayName: displayNameFor(technology),
      kind: 'technology',
      confidence: 0.6,
      source: 'suggested',
    });
  }

  return [...detected.values()].sort((a, b) => b.confidence - a.confidence);
}
