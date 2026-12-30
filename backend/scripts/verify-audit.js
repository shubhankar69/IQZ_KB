/* eslint-disable no-console */
/**
 * Verify the audit columns.
 *
 * Every table in the system carries the same six columns: when it was
 * written and by whom, when it was last changed and by whom, when it was
 * deleted and by whom. A deleted row is kept rather than removed.
 *
 * The check is against the database rather than against the code, because
 * the convention is a property of the schema: a table that quietly lost
 * a column would leave the application compiling and the row without a
 * history.
 *
 *   node scripts/verify-audit.js
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('verify-audit.js');

const { Client } = require('pg');

const AUDIT_COLUMNS = [
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'deleted_at',
  'deleted_by',
];

/**
 * The tables that do not carry the convention.
 *
 * `audit_log` is append-only by design: a log row is an immutable record
 * of something that happened, so "when was this last changed" has no
 * answer to give. `_prisma_migrations` is the migration tool's own
 * bookkeeping.
 */
const EXEMPT = new Set(['_prisma_migrations', 'audit_log']);

async function main() {
  const admin = new Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();

  const tables = await admin.query(`
    SELECT table_name
      FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name
  `);

  console.log(`✓ ${tables.rows.length} tables in the schema`);

  let missing = 0;
  for (const { table_name: table } of tables.rows) {
    const columns = await admin.query(`
      SELECT column_name
        FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1
    `, [table]);

    const have = columns.rows.map((row) => row.column_name);
    const absent = AUDIT_COLUMNS.filter((column) => !have.includes(column));

    if (EXEMPT.has(table)) {
      const extra = absent.length === AUDIT_COLUMNS.length ? ' (exempt)' : `: ${absent.join(', ')}`;
      console.log(`  · ${table}${extra}`);
      continue;
    }

    if (absent.length > 0) {
      console.log(`  ✗ ${table} is missing ${absent.join(', ')}`);
      missing++;
      continue;
    }

    console.log(`  ✓ ${table}`);
  }

  await admin.end();

  if (missing > 0) {
    throw new Error(`${missing} table(s) are missing audit columns.`);
  }

  console.log('\n✓ Every table carries the audit columns.');
}

main().catch((error) => {
  console.error('\nFAILED:', describeError(error).message);
  process.exit(1);
});
