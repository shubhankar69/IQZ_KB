/* eslint-disable no-console */
/**
 * The schema the migrations produce, and the check that they still produce it.
 *
 * A migration that has been applied does not run again. So when a
 * migration file is edited after the fact, every environment that had
 * already run it keeps the old behaviour and every fresh one gets the new
 * behaviour, and nothing says so. That is not a hypothetical: migration
 * 017 was edited after it had been applied, and the `clients` write
 * policies in the live database were still the permissive ones the file
 * used to declare. CI, which migrates from scratch, was green throughout.
 *
 * The check is a committed snapshot. The migrations produce a schema, the
 * schema is written down, and CI asserts that the migrations still
 * produce it. Editing an applied migration changes what the migrations
 * produce, and the snapshot no longer matches, and the build fails.
 *
 *   node apps/api/scripts/schema-policy.js snapshot   # rewrite the snapshot
 *   node apps/api/scripts/schema-policy.js check      # assert it still matches
 *
 * The snapshot is regenerated on purpose, when a migration is supposed to
 * change the schema. That is the point: the change is then written down,
 * and the diff says what changed.
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, summarize } = require('./lib/guard');

const { Client } = require('pg');

const SNAPSHOT_PATH = path.join(__dirname, 'schema-policy.snapshot.json');

const DATABASE_URL =
  process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/iqz_kb';

/**
 * The parts of the schema that a change to a migration would move.
 *
 * The policies are the ones that matter most: a policy is a rule about
 * who may see and who may write a row, and a rule that changed in a file
 * without changing in the database is a rule nobody is enforcing.
 *
 * The columns and the Row Level Security flags are here because they are
 * the same kind of thing. A column that a migration adds is as invisible
 * to an already-migrated database as a policy that changes.
 */
const QUERIES = {
  policies: `
    SELECT c.relname AS table,
           p.polname AS policy,
           p.polcmd::text AS command,
           COALESCE(pg_get_expr(p.polqual, p.polrelid), '') AS using_expr,
           COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS check_expr
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
     ORDER BY c.relname, p.polname
  `,
  columns: `
    SELECT table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
     WHERE table_schema = 'public'
     ORDER BY table_name, column_name
  `,
  rls: `
    SELECT c.relname AS table, c.relrowsecurity AS rls_enabled
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
     ORDER BY c.relname
  `,
};

async function readSchema() {
  const client = new Client({ connectionString: DATABASE_URL });

  try {
    await client.connect();
  } catch (error) {
    console.error(`Could not connect to the database: ${describeError(error).message}`);
    process.exit(1);
  }

  const schema = {};

  for (const [name, query] of Object.entries(QUERIES)) {
    const result = await client.query(query);
    schema[name] = result.rows;
  }

  await client.end();

  return schema;
}

/**
 * The snapshot as a stable string.
 *
 * The order of the rows is decided by the query, and the values are
 * plain strings and booleans, so the same schema always produces the same
 * text and a diff means a change rather than a reordering.
 */
function serialise(schema) {
  return JSON.stringify(schema, null, 2) + '\n';
}

/**
 * What changed between two schemas, said as lines.
 *
 * Only the differences, because a snapshot is long and a difference is
 * what a reader is looking for.
 */
function differences(expected, actual) {
  const lines = [];

  for (const [section, rows] of Object.entries(expected)) {
    const expectedRows = new Set(rows.map((row) => JSON.stringify(row)));
    const actualRows = new Set((actual[section] || []).map((row) => JSON.stringify(row)));

    for (const row of expectedRows) {
      if (!actualRows.has(row)) lines.push(`  - ${section}: ${row}`);
    }

    for (const row of actualRows) {
      if (!expectedRows.has(row)) lines.push(`  + ${section}: ${row}`);
    }
  }

  return lines;
}

async function main() {
  const mode = process.argv[2] || 'check';

  if (mode === 'snapshot') {
    const schema = await readSchema();
    require('fs').writeFileSync(SNAPSHOT_PATH, serialise(schema));
    console.log(`Schema snapshot written to ${SNAPSHOT_PATH}`);
    return;
  }

  if (mode !== 'check') {
    console.error('Usage: node apps/api/scripts/schema-policy.js [snapshot|check]');
    process.exit(1);
  }

  if (!require('fs').existsSync(SNAPSHOT_PATH)) {
    console.error(
      `No schema snapshot at ${SNAPSHOT_PATH}. Run this script with "snapshot" to write one.`,
    );
    process.exit(1);
  }

  const expected = JSON.parse(require('fs').readFileSync(SNAPSHOT_PATH, 'utf8'));
  const actual = await readSchema();

  const lines = differences(expected, actual);

  if (lines.length > 0) {
    console.error('The schema does not match the snapshot.');
    console.error('');
    console.error('  - is in the snapshot but not in the database');
    console.error('  + is in the database but not in the snapshot');
    console.error('');
    console.error(lines.join('\n'));
    console.error('');
    console.error(
      'Either a migration was edited after it had been applied, or the snapshot is out of date.',
    );
    console.error(
      'If the change is intended, rewrite the snapshot: node apps/api/scripts/schema-policy.js snapshot',
    );
    console.error(
      'If it is not, a migration was edited in place. Edit it back, or add a new migration.',
    );
    process.exit(1);
  }

  const counts = Object.entries(expected)
    .map(([section, rows]) => `${rows.length} ${section}`)
    .join(', ');
  console.log(`The schema matches the snapshot (${counts}).`);
}

main().catch((error) => {
  console.error('schema-policy failed:', summarize(error).message ?? error.message);
  process.exit(1);
});
