/* eslint-disable no-console */
/**
 * Verify the search engine and RLS isolation against the seeded data.
 *
 * Runs as the application role (`iqz_app`), with `app.user_id` set exactly
 * the way `withUser()` does it, so this exercises the real RLS policies,
 * the real generated tsvector columns, and the real ranking expression.
 *
 *   node apps/api/scripts/verify-search.js
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-search.js');

const { Client } = require('pg');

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
 * `apps/api/src/modules/search/excerpt.ts`.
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

  await app.connect();
  await identity.connect();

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
    console.log(`RLS enabled on ${enabled} of ${rls.rows.length} tables.`);

    // The seeded author is the RLS subject. The lookup runs on the identity
    // connection: the application role cannot read `users` until it already
    // knows who the user is.
    const seeded = await identity.query(
      `SELECT id, email FROM users WHERE keycloak_sub = 'seed-system' LIMIT 1`,
    );
    if (seeded.rows.length === 0) {
      throw new Error('Seed user not found: run `npm run db:seed` first.');
    }
    const userId = seeded.rows[0].id;
    // The subject is identified by its id. The email address is personal
    // data and the id is what every other table refers to the user by.
    console.log(`RLS subject: ${userId}\n`);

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
    // Every signed-in developer sees every published article. What is still
    // private is a draft: it is visible to its author and to curators.
    console.log('\n── 5. Visibility ──');

    const probe = await identity.query(`
      INSERT INTO users (keycloak_sub, email, display_name, role)
      VALUES ('probe-nogrants', 'probe@example.invalid', 'Probe', 'developer')
      ON CONFLICT (keycloak_sub) DO UPDATE SET email = EXCLUDED.email
      RETURNING id
    `);
    const probeId = probe.rows[0].id;

    await app.query(`SELECT set_config('app.user_id', $1, true)`, [probeId]);
    const probeRows = await app.query(
      `SELECT count(*)::int AS n FROM articles WHERE status = 'published'`,
    );
    console.log(
      `  user with NO client grants sees ${probeRows.rows[0].n} published articles`,
    );

    await app.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    const grantRows = await app.query(
      `SELECT count(*)::int AS n FROM articles WHERE status = 'published'`,
    );
    console.log(
      `  user WITH client grants sees ${grantRows.rows[0].n} published articles`,
    );

    if (probeRows.rows[0].n !== grantRows.rows[0].n) {
      console.log(
        '  ✗ Visibility is still gated on client access. Everyone should see every published article.',
      );
      process.exitCode = 1;
    } else {
      console.log('  ✓ Visibility is open: every published article is visible to everyone.');
    }

    await identity.query('DELETE FROM users WHERE keycloak_sub = $1', [
      'probe-nogrants',
    ]);

    await app.query('COMMIT');
  } finally {
    await app.end();
    await identity.end();
  }
}

main().catch((error) => {
  console.error(describeError(error));
  process.exit(1);
});
