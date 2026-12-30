/* eslint-disable no-console */
/**
 * Remove the rows a verification script created.
 *
 * Deleting an article, a client or a project is a soft delete now: the
 * row is kept and stamped with who deleted it, so a script that creates
 * a throwaway and deletes it leaves a tombstone behind. The scripts are
 * supposed to leave the database as they found it, and a database that
 * grows a tombstone on every run is not that.
 *
 * The tombstones are removed with a hard delete, through the migration
 * connection. The audit log still holds the record of the deletion, which
 * is the point of having kept it.
 */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const { assertNotProduction, describeError, redact, summarize } = require('./lib/guard');

assertNotProduction('purge.js');

const { Client } = require('pg');

/** The tables a script may purge. Anything else is a mistake. */
const PURGEABLE = new Set(['articles', 'clients', 'projects', 'tags', 'users']);

/**
 * Remove the given rows, and whatever hangs off them.
 *
 *   await purge({ articles: [id], clients: [id] });
 */
async function purge(rows) {
  const entries = Object.entries(rows).filter(([, ids]) => ids && ids.length > 0);
  if (entries.length === 0) return;

  for (const [table] of entries) {
    if (!PURGEABLE.has(table)) {
      throw new Error(`Refusing to purge "${table}": not a purgeable table.`);
    }
  }

  const client = new Client({ connectionString: process.env.DATABASE_MIGRATION_URL });
  await client.connect();

  try {
    for (const [table, ids] of entries) {
      const result = await client.query(
        `DELETE FROM ${table} WHERE id = ANY($1::uuid[])`,
        [ids],
      );
      console.log(`  · purged ${result.rowCount} row(s) from ${table}`);
    }
  } finally {
    await client.end();
  }
}

module.exports = { purge };
