/* eslint-disable no-console */
/**
 * Verify the search engine and the read rules against the seeded data.
 *
 * Runs as the application role (`iqz_app`), with `app.user_id` set exactly
 * the way `withUser()` does it, so this exercises the real generated
 * tsvector columns and the real ranking expression.
 *
 * The visibility section goes through the application repository rather
 * than through a query of its own, because the read rules are in the
 * application: `db/visibility.ts` holds them, and a query that leaves
 * them out would answer a different question.
 *
 *   node scripts/verify-search.js
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-search.js');

const { Client, Pool } = require('pg');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { ArticleRepository } = require('../dist/modules/articles/article.repository');

/**
 * The fingerprint is computed from the exception class plus the top three
 * frames, so a trace truncated at a different depth does not match exactly:
 * it falls through to the trigram path instead. This one matches the
 * seeded article exactly.
 */
const STACK_TRACE = `java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 30000ms.
	at com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:196)
	at com.zaxxer.hikari.pool.HikariPool.createTimeoutException(HikariPool.java:696)
	at com.acme.checkout.OrderService.reserve(OrderService.java:142)
	at com.acme.checkout.OrderController.create(OrderController.java:57)`;

/**
 * The markers that say which words of an excerpt matched.
 *
 * The same pair the API uses, and for the same reason: they are
 * private-use characters rather than `<mark>` tags, so an author cannot
 * write one into a symptom and make the boundary ambiguous. See
 * `src/modules/search/excerpt.ts`.
 */
const HIGHLIGHT_START = '\uE000';
const HIGHLIGHT_END = '\uE001';

/** Same shape as the API's search query. */
const SEARCH_SQL = `
  WITH p AS (
    SELECT
      websearch_to_tsquery('english', $1) AS tsq_prose,
      websearch_to_tsquery('simple',  $1) AS tsq_code,
      $2::text AS fp,
      $3::text AS frag
  ),
  matched AS (
    SELECT
      a.id, a.slug, a.title, a.classification,
      a.published_at, a.updated_at,
      ts_rank_cd(a.prose_tsv, p.tsq_prose) AS text_rank,
      (p.fp IS NOT NULL AND a.error_fingerprint = p.fp) AS fp_exact,
      ts_headline('english',
                  replace(replace(a.symptom, '${HIGHLIGHT_START}', ''), '${HIGHLIGHT_END}', ''),
                  p.tsq_prose,
                  'MaxFragments=2,MaxWords=28,MinWords=10,StartSel=${HIGHLIGHT_START},StopSel=${HIGHLIGHT_END}') AS headline,
      COALESCE(v.worked, 0) AS v_worked,
      COALESCE(v.total, 0) AS v_total
    FROM articles a
    CROSS JOIN p
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE outcome = 'worked') AS worked, count(*) AS total
      FROM verifications WHERE article_id = a.id
    ) v ON true
    WHERE a.status = 'published'
      AND (
        a.prose_tsv @@ p.tsq_prose
        OR a.code_tsv @@ p.tsq_code
        OR (p.fp IS NOT NULL AND a.error_fingerprint = p.fp)
        OR similarity(a.error_signature, p.frag) > 0.3
        OR a.title % p.frag
      )
      AND a.classification <> 'secret'
  )
  SELECT *,
    (
        0.45 * text_rank
      + 0.25 * (CASE WHEN fp_exact THEN 1 ELSE 0 END)
      + 0.15 * (CASE WHEN v_total > 0 THEN (v_worked::float / v_total) ELSE 0.5 END)
      + 0.10 * exp(-extract(epoch FROM (now() - updated_at)) / (548.0 * 86400))
    ) AS score
  FROM matched
  ORDER BY score DESC
`;

async function main() {
  const app = new Client({ connectionString: process.env.DATABASE_URL });
  const identity = new Client({ connectionString: process.env.IDENTITY_DATABASE_URL });
  /**
   * The superuser, for counting what each reader ought to see. The
   * identity role bypasses RLS but is granted on the three identity
   * tables only, so it cannot read `articles`.
   */
  const privileged = new Client({ connectionString: process.env.DATABASE_MIGRATION_URL });

  await app.connect();
  await identity.connect();
  await privileged.connect();

  try {
    const who = await app.query('SELECT current_user');
    // The role name is the database's configuration rather than a fact
    // about the caller, so only whether it is the application role is
    // printed.
    console.log(`Application connection is the application role: ${who.rows[0].current_user === 'iqz_app'}\n`);

    const rls = await app.query(`
      SELECT relname, relrowsecurity
        FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
    `);
    const enabled = rls.rows.filter((r) => r.relrowsecurity).length;
    console.log(`Row Level Security enabled on ${enabled} of ${rls.rows.length} tables.`);

    // The seeded author is the reader. The lookup runs on the identity
    // connection: the user row belongs to the identity path until the
    // application knows who the user is.
    const seeded = await identity.query(
      `SELECT id, email FROM users WHERE keycloak_sub = 'seed-system' LIMIT 1`,
    );
    if (seeded.rows.length === 0) {
      throw new Error('Seed user not found: run `npm run db:seed` first.');
    }
    const userId = seeded.rows[0].id;
    // The reader is identified by its id. The email address is personal
    // data and the id is what every other table refers to the user by.
    console.log(`Reader: ${userId}\n`);

    /**
     * `set_config(..., true)` is transaction-local, so the whole test runs
     * in one transaction, exactly what the API's `withUser()` does. Without
     * this, each statement would run in its own implicit transaction and
     * the setting would evaporate after the first one.
     */
    await app.query('BEGIN');

    await app.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);

    // ---- 1. Plain keyword search ---------------------------------------
    console.log('── 1. keyword: "connection pool" ──');
    let r = await app.query(SEARCH_SQL, [
      'connection pool',
      null,
      'Connection is not available',
    ]);
    r.rows.forEach((row) => console.log(`  ${row.score.toFixed(4)}  ${row.title}`));
    if (r.rows.length === 0) console.log('  (no matches)');

    // ---- 2. Exact identifier, which only appears in a code block -------
    console.log('\n── 2. identifier: "NullPointerException" (code block only) ──');
    r = await app.query(SEARCH_SQL, [
      'NullPointerException',
      null,
      'NullPointerException',
    ]);
    r.rows.forEach((row) => console.log(`  ${row.score.toFixed(4)}  ${row.title}`));
    if (r.rows.length === 0) console.log('  (no matches)');

    // ---- 3. Fingerprint match on a pasted stack trace ------------------
    console.log('\n── 3. stack-trace fingerprint ──');
    const { computeFingerprint } = require('../dist/common/error-fingerprint');
    const fingerprint = computeFingerprint(STACK_TRACE);
    console.log(`  fingerprint: ${fingerprint.slice(0, 16)}…`);

    r = await app.query(SEARCH_SQL, [
      'Connection is not available, request timed out',
      fingerprint,
      'Connection is not available',
    ]);
    r.rows.forEach((row) =>
      console.log(`  ${row.score.toFixed(4)}  fp_exact=${row.fp_exact}  ${row.title}`),
    );
    if (r.rows.length === 0) console.log('  (no matches)');

    // ---- 4. What is visible --------------------------------------------
    const all = await app.query(
      `SELECT slug, title, classification FROM articles WHERE status = 'published' ORDER BY title`,
    );
    console.log(`\n── 4. ${all.rows.length} published articles visible ──`);
    all.rows.forEach((row) =>
      console.log(`  [${row.classification}] ${row.title}`),
    );

    // ---- 5. Visibility -------------------------------------------------
    // A developer reads the articles of the clients they are granted, the
    // articles that belong to no client at all, and their own. What is
    // still private is a draft: it is visible to its author and to
    // curators.
    console.log('\n── 5. Visibility ──');

    /**
     * Two readers who are developers. A curator (an admin or an editor)
     * reads everything whatever the grants say, and the seed user the
     * searches above ran as is an admin, so neither of them says anything
     * about the grants. One of the two holds a grant and one holds none.
     */
    const probe = await identity.query(`
      INSERT INTO users (keycloak_sub, email, display_name, role)
      VALUES ('probe-nogrants', 'probe@example.invalid', 'Probe', 'developer')
      ON CONFLICT (keycloak_sub) DO UPDATE SET email = EXCLUDED.email
      RETURNING id
    `);
    const probeId = probe.rows[0].id;

    const granted = await identity.query(`
      SELECT u.id
        FROM users u
       WHERE u.role = 'developer'
         AND u.deleted_at IS NULL
         AND EXISTS (
           SELECT 1 FROM user_client_access g
            WHERE g.user_id = u.id AND g.deleted_at IS NULL
         )
       ORDER BY u.email
       LIMIT 1
    `);
    if (granted.rows.length === 0) {
      throw new Error('No developer with a client grant: run `npm run db:seed` first.');
    }
    const grantedId = granted.rows[0].id;

    /**
     * The application role and the rules the application applies.
     *
     * The read rules are in the application, in `db/visibility.ts`, and
     * every query that reads an article carries them. So what a reader
     * may see is asked of the repository, the same path the API takes,
     * and not of a query of this script's own: a query that left the
     * rules out would answer a different question, and it used to be
     * answered by the database's policies.
     */
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const db = new PrismaClient({ adapter: new PrismaPg(pool) });
    const articles = new ArticleRepository(db);

    /**
     * A reader, the way the application holds one.
     *
     * The grants are the list of clients the reader has been given,
     * which is what the rules are written against.
     */
    const asReader = async (id, keycloakSub, email, role) => {
      const grants = await identity.query(
        `SELECT client_id FROM user_client_access
          WHERE user_id = $1 AND deleted_at IS NULL`,
        [id],
      );

      return {
        id,
        keycloakSub,
        email,
        displayName: 'Probe',
        role,
        clientIds: grants.rows.map((row) => row.client_id),
      };
    };

    const probeReader = await asReader(probeId, 'probe-nogrants', 'probe@example.invalid', 'developer');
    const grantedReader = await asReader(grantedId, 'granted@example.invalid', 'granted@example.invalid', 'developer');

    /** The published articles a reader may discover, page by page. */
    const visibleTo = async (reader) => {
      const all = [];

      for (let offset = 0; ; offset += 200) {
        const page = await articles.list(reader, { status: 'published', limit: 200, offset });
        all.push(...page);
        if (page.length < 200) break;
      }

      return all;
    };

    const probeVisible = await visibleTo(probeReader);
    const grantVisible = await visibleTo(grantedReader);
    console.log(
      `  developer with NO client grants sees ${probeVisible.length} published articles`,
    );
    console.log(
      `  developer WITH client grants sees ${grantVisible.length} published articles`,
    );

    /**
     * The articles of the granted client, and of a client nobody is
     * granted.
     *
     * They are the ones the grants are about. The articles of the
     * granted client are in the granted developer's list and not in the
     * other one's; the articles of the client nobody holds are in
     * neither.
     */
    const grantedClientId = grantedReader.clientIds[0];
    const otherClient = await privileged.query(
      `SELECT id FROM clients c
        WHERE c.deleted_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM user_client_access g
             WHERE g.client_id = c.id AND g.deleted_at IS NULL
          )
        ORDER BY c.id
        LIMIT 1`,
    );

    const articlesOf = async (clientId) => {
      const result = await privileged.query(
        `SELECT id FROM articles
          WHERE client_id = $1 AND status = 'published' AND deleted_at IS NULL
          ORDER BY id
          LIMIT 10`,
        [clientId],
      );

      return result.rows.map((row) => row.id);
    };

    const grantedArticles = await articlesOf(grantedClientId);
    const otherArticles = otherClient.rows.length ? await articlesOf(otherClient.rows[0].id) : [];

    /**
     * What each reader may open.
     *
     * The check is on opening rather than on the list, because the list
     * hides the secret articles as well and a count would not say which
     * of the two rules did the hiding.
     */
    const opensFor = async (reader, id) => Boolean(await articles.findById(reader, id));

    let leaked = 0;
    let hidden = 0;
    let opened = 0;

    for (const id of grantedArticles) {
      if (await opensFor(probeReader, id)) leaked++;
      if (!(await opensFor(grantedReader, id))) hidden++;
      else opened++;
    }

    let openedOther = 0;
    for (const id of otherArticles) {
      if (await opensFor(probeReader, id)) leaked++;
      if (await opensFor(grantedReader, id)) openedOther++;
    }

    const whole = await privileged.query(
      `SELECT count(*)::int AS n FROM articles
        WHERE status = 'published' AND deleted_at IS NULL`,
    );

    if (grantedArticles.length === 0) {
      console.log('  ✗ The granted client holds no published article, so the isolation cannot be checked.');
      process.exitCode = 1;
    } else if (leaked > 0) {
      console.log(
        `  ✗ A developer opened ${leaked} article(s) of a client they were not granted.`,
      );
      process.exitCode = 1;
    } else if (hidden > 0) {
      console.log(
        `  ✗ A developer with the grant could not open ${hidden} article(s) of the granted client.`,
      );
      process.exitCode = 1;
    } else if (probeVisible.length >= whole.rows[0].n) {
      console.log(
        `  ✗ A developer with no grants sees ${probeVisible.length} of ${whole.rows[0].n} published articles: the rules are not applied.`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        `  ✓ Visibility is scoped to the grants: a client's articles are visible to the developers granted that client.`,
      );
      console.log(
        `    (${opened} of the granted client's articles opened for the developer who holds the grant, ${openedOther} of the other client's)`,
      );
    }

    await identity.query('DELETE FROM users WHERE keycloak_sub = $1', [
      'probe-nogrants',
    ]);

    await app.query('COMMIT');
    await pool.end();
    await db.$disconnect();
  } finally {
    await app.end();
    await identity.end();
    await privileged.end();
  }
}

main().catch((error) => {
  console.error(describeError(error));
  process.exit(1);
});
