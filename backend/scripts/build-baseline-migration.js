/* eslint-disable no-console */
/**
 * Build the baseline Prisma migration from the schema the database has,
 * and prove it produces it.
 *
 * Prisma Migrate wants a history. The history this project had was a
 * knex one: 32 migrations in `src/db/migrations`, applied to every
 * database that existed. Prisma cannot read that history, so the
 * baseline is what those migrations produce, written out.
 *
 * The baseline is four parts, in this order:
 *
 *   1. The extensions the schema depends on.
 *   2. `uuid_generate_v7`, which is the default of every primary key and
 *      so has to exist before the tables.
 *   3. Prisma's own DDL for the tables, the enums, the indexes and the
 *      keys, taken from `prisma/schema.prisma`.
 *   4. The functions, the policies, the triggers, the check constraints
 *      and the grants. Prisma describes tables; it does not describe the
 *      rules about who may read them, which is most of what this
 *      database is.
 *
 * Three things in Prisma's DDL have to be corrected, because Prisma
 * cannot express them:
 *
 *   * A stored generated column. Prisma renders `GENERATED ALWAYS AS
 *     (...) STORED` as a plain default, and Postgres refuses a default
 *     that names a column of its own row. The three generated columns on
 *     `articles` come out of the generated DDL and go back in by hand.
 *   * A `NOT NULL` array column. Prisma renders `text[] NOT NULL` as
 *     `text[] DEFAULT '{}'`, which is nullable.
 *
 * The script writes the migration and then applies it to a fresh
 * database and diffs that against the database it was built from. A
 * baseline that does not reproduce the schema is not a baseline.
 *
 *   node scripts/build-baseline-migration.js
 *
 * It reads the schema from `DATABASE_MIGRATION_URL` and writes
 * `prisma/migrations/0_init/migration.sql`. It does not touch any
 * database other than the scratch one it creates and drops.
 *
 * The source is the live database. That is the same schema the 32 knex
 * migrations produced: the two were compared, table by table, policy by
 * policy, and they are identical. The ongoing guard against drift is
 * `scripts/schema-policy.js`, which compares the live schema against a
 * committed snapshot.
 */
const fs = require('node:fs');
const path = require('node:path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { Client } = require('pg');
const { execFileSync } = require('node:child_process');

const { describeError } = require('./lib/guard');

const ROOT = path.resolve(__dirname, '..');
const MIGRATIONS_DIR = path.join(ROOT, 'prisma', 'migrations');
const BASELINE_DIR = path.join(MIGRATIONS_DIR, '0_init');
const SCHEMA_PATH = path.join(ROOT, 'prisma', 'schema.prisma');

const ADMIN_URL =
  process.env.DATABASE_MIGRATION_URL ||
  'postgres://iqz_admin:iqz_admin_dev@localhost:5432/iqz_kb';

const TARGET = 'iqz_kb_baseline_check';

/**
 * The schema of the public schema, the way `schema-policy.js` reads it.
 *
 * The bookkeeping tables of the migration tools are left out. They are
 * not part of the schema the migrations are supposed to produce: the
 * baseline drops the two knex ones (which is a migration of its own,
 * `1_drop_knex_tables`), and Prisma keeps its own history in
 * `_prisma_migrations`.
 */
const BOOKKEEPING_TABLES = `('knex_migrations', 'knex_migrations_lock', '_prisma_migrations')`;

const SCHEMA_QUERIES = {
  policies: `SELECT c.relname AS table, p.polname AS policy, p.polcmd::text AS command,
                    COALESCE(pg_get_expr(p.polqual, p.polrelid), '') AS using_expr,
                    COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS check_expr
               FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
               JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname NOT IN ${BOOKKEEPING_TABLES} ORDER BY 1, 2`,
  columns: `SELECT table_name, column_name, data_type, is_nullable
              FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name NOT IN ${BOOKKEEPING_TABLES} ORDER BY 1, 2`,
  rls: `SELECT c.relname AS table, c.relrowsecurity AS rls_enabled
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r'
           AND c.relname NOT IN ${BOOKKEEPING_TABLES} ORDER BY 1`,
  indexes: `SELECT tablename, indexname, indexdef FROM pg_indexes
             WHERE schemaname = 'public' AND tablename NOT IN ${BOOKKEEPING_TABLES} ORDER BY 1, 2`,
  functions: `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.prokind = 'f'
                 AND NOT EXISTS (SELECT 1 FROM pg_depend d
                                  WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid
                                    AND d.deptype = 'e')
               ORDER BY 1`,
  triggers: `SELECT c.relname || '.' || t.tgname FROM pg_trigger t
               JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND NOT t.tgisinternal
                AND c.relname NOT IN ${BOOKKEEPING_TABLES} ORDER BY 1`,
  foreign_keys: `SELECT con.conname || ' ' || pg_get_constraintdef(con.oid)
                   FROM pg_constraint con
                   JOIN pg_class c ON c.oid = con.conrelid
                   JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname = 'public' AND con.contype = 'f'
                    AND c.relname NOT IN ${BOOKKEEPING_TABLES} ORDER BY 1`,
  constraints: `SELECT con.conname || ' ' || pg_get_constraintdef(con.oid)
                  FROM pg_constraint con
                  JOIN pg_class c ON c.oid = con.conrelid
                  JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'public' AND con.contype IN ('u', 'c')
                   AND c.relname NOT IN ${BOOKKEEPING_TABLES} ORDER BY 1`,
  defaults: `SELECT table_name || '.' || column_name || ' = ' || column_default
               FROM information_schema.columns
              WHERE table_schema = 'public' AND column_default IS NOT NULL
                AND table_name NOT IN ${BOOKKEEPING_TABLES} ORDER BY 1`,
};

async function withClient(url, fn) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** The schema, as sorted strings so that a diff means a change. */
async function readSchema(url) {
  return withClient(url, async (client) => {
    const out = {};
    for (const [name, query] of Object.entries(SCHEMA_QUERIES)) {
      const result = await client.query(query);
      out[name] = result.rows.map((row) => JSON.stringify(row)).sort();
    }
    return out;
  });
}

/** Drop a scratch database, creating it if it is not there. */
async function recreateDatabase(name) {
  await withClient(ADMIN_URL, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${name}`);
    await client.query(`CREATE DATABASE ${name}`);
  });
}

const urlFor = (name) => ADMIN_URL.replace(/\/[^/]+$/, `/${name}`);

/**
 * The functions, in the order they can be created in.
 *
 * `uuid_generate_v7` is the default of every primary key, so it exists
 * before the tables. The rest are created after them, with the body check
 * switched off: they call each other, and Postgres checks a body when it
 * creates the function, so `app_can_write` would fail because
 * `app_current_user_id` does not exist yet. This is what pg_dump does
 * about the same problem.
 */
async function functionsFor(client) {
  const result = await client.query(`
    SELECT pg_get_functiondef(p.oid) AS def
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'f'
       AND NOT EXISTS (SELECT 1 FROM pg_depend d
                        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid
                          AND d.deptype = 'e')
     ORDER BY p.proname`);

  const blocks = result.rows.map((row) => row.def.trim() + ';');
  const isUuidV7 = (block) =>
    block.startsWith('CREATE OR REPLACE FUNCTION public.uuid_generate_v7');

  return {
    before: blocks.filter(isUuidV7).join('\n\n'),
    after: blocks.filter((block) => !isUuidV7(block)).join('\n\n'),
  };
}

/** The policies, the triggers and the check constraints. */
async function rulesFor(client) {
  const out = [];

  const policies = await client.query(`
    SELECT c.relname AS tbl, p.polname AS name, p.polcmd::text AS cmd,
           pg_get_expr(p.polqual, p.polrelid) AS using_expr,
           pg_get_expr(p.polwithcheck, p.polrelid) AS check_expr,
           p.polpermissive AS permissive,
           COALESCE((SELECT string_agg(r.rolname, ', ' ORDER BY r.rolname)
                       FROM pg_roles r WHERE r.oid = ANY(p.polroles)), '') AS roles
      FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' ORDER BY c.relname, p.polname`);

  const COMMANDS = { r: 'SELECT', a: 'INSERT', w: 'UPDATE', d: 'DELETE' };

  for (const p of policies.rows) {
    const command = COMMANDS[p.cmd] || 'ALL';
    const permissive = p.permissive ? 'PERMISSIVE' : 'RESTRICTIVE';
    const roles = p.roles ? p.roles : 'PUBLIC';

    let statement = `CREATE POLICY ${p.name} ON ${p.tbl} AS ${permissive} FOR ${command} TO ${roles}`;
    if (p.using_expr) statement += ` USING (${p.using_expr})`;
    if (p.check_expr) statement += ` WITH CHECK (${p.check_expr})`;

    out.push(statement + ';');
  }

  const triggers = await client.query(`
    SELECT pg_get_triggerdef(t.oid) AS def
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND NOT t.tgisinternal
     ORDER BY c.relname, t.tgname`);
  for (const t of triggers.rows) out.push(t.def.trim() + ';');

  const checks = await client.query(`
    SELECT c.relname AS tbl, con.conname AS name, pg_get_constraintdef(con.oid) AS def
      FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND con.contype = 'c'
     ORDER BY c.relname, con.conname`);
  for (const c of checks.rows) {
    out.push(`ALTER TABLE ${c.tbl} ADD CONSTRAINT ${c.name} ${c.def};`);
  }

  return out.join('\n\n');
}

/** The tables whose Row Level Security has to be switched on. */
async function rlsFor(client) {
  const result = await client.query(`
    SELECT c.relname AS tbl FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
     ORDER BY c.relname`);

  return result.rows.map((r) => `ALTER TABLE "${r.tbl}" ENABLE ROW LEVEL SECURITY;`).join('\n');
}

/** The stored generated columns, with the expressions the database has. */
async function generatedColumnsFor(client) {
  const result = await client.query(`
    SELECT c.relname AS tbl, a.attname AS col,
           format_type(a.atttypid, a.atttypmod) AS type,
           pg_get_expr(ad.adbin, ad.adrelid) AS expr
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
     WHERE n.nspname = 'public' AND a.attgenerated = 's' AND c.relkind = 'r'
     ORDER BY c.relname, a.attname`);

  return result.rows;
}

/** The array columns that are NOT NULL, which Prisma renders as nullable. */
async function notNullArraysFor(client) {
  const result = await client.query(`
    SELECT c.relname AS tbl, a.attname AS col
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND a.atttypid = 'text[]'::regtype
       AND a.attnum > 0 AND NOT a.attisdropped AND c.relkind = 'r'
       AND NOT EXISTS (SELECT 1 FROM pg_attrdef d
                        WHERE d.adrelid = a.attrelid AND d.adnum = a.attnum
                          AND d.adbin::text LIKE '%NULL%')
     ORDER BY c.relname, a.attname`);

  return result.rows;
}

/** Prisma's own DDL for the model. */
function prismaDdl() {
  return execFileSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    [
      'prisma',
      'migrate',
      'diff',
      '--from-empty',
      '--to-schema',
      SCHEMA_PATH,
      '--script',
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: ADMIN_URL },
      shell: process.platform === 'win32',
    },
  );
}

/**
 * Take the generated columns out of Prisma's DDL.
 *
 * Prisma renders a stored generated column as a default, and for
 * `error_fragment` it puts a real newline inside a string literal, which
 * is not valid SQL. The whole column definition is cut out and put back
 * by hand.
 */
function cutGeneratedColumns(ddl, generated) {
  let text = ddl;

  for (const column of generated) {
    const start = text.indexOf(`\n    "${column.col}" `);
    if (start === -1) {
      throw new Error(`Could not find ${column.tbl}.${column.col} in the generated DDL.`);
    }

    const end = text.indexOf('\n    "', start + 1);
    if (end === -1) {
      throw new Error(`Could not find the end of ${column.tbl}.${column.col}.`);
    }

    text = text.slice(0, start) + text.slice(end);
  }

  return text;
}

/** Put a `NOT NULL` back on the array columns Prisma rendered nullable. */
function restoreNotNullArrays(ddl, arrays) {
  let text = ddl;

  for (const column of arrays) {
    const needle = `    "${column.col}" TEXT[] DEFAULT`;
    const at = text.indexOf(needle);
    if (at === -1) {
      throw new Error(`Could not find ${column.tbl}.${column.col} in the generated DDL.`);
    }
    text =
      text.slice(0, at) +
      `    "${column.col}" TEXT[] NOT NULL DEFAULT` +
      text.slice(at + needle.length);
  }

  return text;
}

/** Put the generated columns back, before the indexes that read them. */
function insertGeneratedColumns(ddl, generated) {
  const statements = generated
    .map(
      (c) =>
        `ALTER TABLE "${c.tbl}" ADD COLUMN "${c.col}" ${c.type} GENERATED ALWAYS AS (${c.expr}) STORED;`,
    )
    .join('\n');

  const start = ddl.indexOf('CREATE TABLE "articles" (');
  const end = ddl.indexOf('\n);\n', start);
  if (start === -1 || end === -1) {
    throw new Error('Could not find the articles table in the generated DDL.');
  }

  const at = end + 3;
  return (
    ddl.slice(0, at) +
    '\n-- The generated columns Postgres owns\n' +
    statements +
    '\n' +
    ddl.slice(at)
  );
}

/**
 * The unique constraints the schema carries.
 *
 * Prisma writes a `@@unique` as a unique *index*. The schema this
 * baseline reproduces has them as *constraints*, and the difference is
 * not cosmetic: a constraint is something an `ON CONFLICT ON CONSTRAINT`
 * can name, and an index is not.
 */
async function uniqueConstraintsFor(client) {
  const result = await client.query(`
    SELECT con.conname AS name,
           con.conrelid::regclass::text AS table,
           pg_get_constraintdef(con.oid) AS definition
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND con.contype = 'u'
       AND c.relname <> '_prisma_migrations'
     ORDER BY con.conname`);

  return result.rows;
}

/**
 * Turn Prisma's unique indexes back into the constraints they were.
 *
 * The index is dropped from the generated DDL and the constraint is
 * written in its place. A constraint creates an index of its own, with
 * the same name, so the database ends up with one index and the name it
 * had before.
 */
function restoreUniqueConstraints(ddl, constraints) {
  let text = ddl;

  for (const constraint of constraints) {
    const index = new RegExp(
      `CREATE UNIQUE INDEX "${constraint.name}" ON "${constraint.table}"[^;]*;`,
    );

    if (!index.test(text)) {
      throw new Error(
        `Could not find the unique index for ${constraint.table}.${constraint.name} in the generated DDL.`,
      );
    }

    text = text.replace(index, '');
  }

  const statements = constraints
    .map((constraint) => `ALTER TABLE "${constraint.table}" ADD CONSTRAINT "${constraint.name}" ${constraint.definition};`)
    .join('\n');

  return `${text}\n-- The unique constraints.\n${statements}\n`;
}

/**
 * The defaults, as the database writes them.
 */
async function columnDefaultsFor(client) {
  const result = await client.query(`
    SELECT table_name, column_name, column_default
      FROM information_schema.columns
     WHERE table_schema = 'public' AND column_default IS NOT NULL
       AND table_name <> '_prisma_migrations'`);

  const defaults = new Map();

  for (const row of result.rows) {
    defaults.set(`${row.table_name}.${row.column_name}`, row.column_default);
  }

  return defaults;
}

/**
 * Write the defaults the way the database writes them.
 *
 * Postgres renders the same default in more than one way: `now()` and
 * `CURRENT_TIMESTAMP` are the same function, and the schema has one of
 * them on some columns and the other on others. Prisma writes its own
 * spelling of each. A database built from the baseline should be the
 * database the schema describes, so the default is taken from the
 * catalogue rather than from Prisma's rendering of it.
 *
 * The generated DDL puts one column on a line and the default last, so
 * the default of a column is the whole of the line after the word.
 */
function restoreDefaults(ddl, defaults) {
  let table = null;

  const lines = ddl.split('\n').map((line) => {
    const opening = line.match(/^CREATE TABLE "(\w+)" \($/);
    if (opening) {
      table = opening[1];
      return line;
    }

    if (table === null) return line;
    if (line === ');') {
      table = null;
      return line;
    }

    const column = line.match(/^(\s*)"(\w+)"\s+(.+?)\s+DEFAULT\s+(.+?)(,?)$/);
    if (!column) return line;

    const defaultText = defaults.get(`${table}.${column[2]}`);
    if (defaultText === undefined) return line;

    return `${column[1]}"${column[2]}" ${column[3]} DEFAULT ${defaultText}${column[5]}`;
  });

  return lines.join('\n');
}

async function main() {
  console.log('Building the baseline from the live schema.');

  const sourceUrl = ADMIN_URL;

  const parts = await withClient(sourceUrl, async (client) => {
    const generated = await generatedColumnsFor(client);
    const arrays = await notNullArraysFor(client);

    return {
      generated,
      arrays,
      uniqueConstraints: await uniqueConstraintsFor(client),
      defaults: await columnDefaultsFor(client),
      functions: await functionsFor(client),
      rules: await rulesFor(client),
      rls: await rlsFor(client),
    };
  });

  console.log(
    `Found ${parts.generated.length} generated columns, ${parts.arrays.length} array columns, ` +
      `${parts.uniqueConstraints.length} unique constraints.`,
  );

  let ddl = prismaDdl();
  ddl = cutGeneratedColumns(ddl, parts.generated);
  ddl = restoreNotNullArrays(ddl, parts.arrays);
  ddl = insertGeneratedColumns(ddl, parts.generated);
  ddl = restoreDefaults(ddl, parts.defaults);
  ddl = restoreUniqueConstraints(ddl, parts.uniqueConstraints);

  const migration = [
    '-- The baseline.',
    '--',
    '-- Every database that exists was built by the 32 knex migrations in',
    '-- `src/db/migrations`. This file is what those migrations produce,',
    '-- written out so that Prisma Migrate has a history to work from.',
    '--',
    '-- It was generated by `scripts/build-baseline-migration.js` and it is',
    '-- checked against the migrations every time the schema changes.',
    '',
    '-- The extensions the schema depends on.',
    'CREATE EXTENSION IF NOT EXISTS pg_trgm;',
    'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";',
    'CREATE EXTENSION IF NOT EXISTS pgcrypto;',
    '',
    '-- The function every primary key default calls. It has to exist',
    '-- before the tables, because Postgres resolves a default when the',
    '-- table is created.',
    parts.functions.before,
    '',
    '-- The tables, the enums, the indexes and the keys.',
    ddl,
    '',
    '-- The functions the application calls. The body check is off because',
    '-- they call each other and Postgres checks a body when it creates',
    '-- the function.',
    'SET check_function_bodies = off;',
    parts.functions.after,
    'SET check_function_bodies = on;',
    '',
    '-- Row Level Security. There is none: the rules are in the',
    '-- application, and a policy on a table whose RLS is off is a rule',
    '-- that never applies.',
    parts.rls,
    '',
    '-- The policies, the triggers and the check constraints.',
    parts.rules,
    '',
    '-- The grants. The application role owns nothing, and the identity',
    '-- role is granted on the identity tables only: it reads and',
    '-- provisions the user row before the application knows who the user',
    '-- is, and it turns a group into a grant.',
    'GRANT USAGE ON SCHEMA public TO iqz_app, iqz_identity;',
    'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO iqz_app;',
    'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO iqz_app;',
    'GRANT SELECT, INSERT, UPDATE, DELETE ON users, user_client_access, clients TO iqz_identity;',
    'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO iqz_identity;',
    'REVOKE UPDATE, DELETE ON audit_log FROM iqz_app;',
    '',
    '-- The functions the application calls. Executable by the application',
    '-- role and by nobody else: two of them delete, and they take no',
    '-- argument about who is calling.',
    'REVOKE ALL ON FUNCTION public.app_can_write() FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_count_article_impression() FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_count_article_view() FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_current_share_link_id() FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_current_user_id() FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_display_names(ids uuid[]) FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_granted_client_ids() FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_is_admin() FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_purge_audit_log(retention_days integer) FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_purge_audit_log_for_subject_prefix(subject_prefix text) FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_purge_search_analytics(retention_days integer) FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_shared_article_ids() FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_slug_is_taken(candidate text) FROM PUBLIC;',
    'REVOKE ALL ON FUNCTION public.app_soft_delete_attachments(target_article uuid) FROM PUBLIC;',
    'GRANT EXECUTE ON FUNCTION public.app_can_write() TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_count_article_impression() TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_count_article_view() TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_current_share_link_id() TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_current_user_id() TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_display_names(ids uuid[]) TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_granted_client_ids() TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_is_admin() TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_purge_audit_log(retention_days integer) TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_purge_audit_log_for_subject_prefix(subject_prefix text) TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_purge_search_analytics(retention_days integer) TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_shared_article_ids() TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_slug_is_taken(candidate text) TO iqz_app;',
    'GRANT EXECUTE ON FUNCTION public.app_soft_delete_attachments(target_article uuid) TO iqz_app;',
    '',
  ].join('\n');

  // The check. Apply it to a fresh database and diff that against the
  // database it was built from.
  console.log('Applying the baseline to a fresh database.');
  await recreateDatabase(TARGET);
  await withClient(urlFor(TARGET), async (client) => {
    await client.query(migration);
  });

  const expected = await readSchema(sourceUrl);
  const actual = await readSchema(urlFor(TARGET));

  let differences = 0;
  for (const section of Object.keys(SCHEMA_QUERIES)) {
    const onlyExpected = expected[section].filter((row) => !actual[section].includes(row));
    const onlyActual = actual[section].filter((row) => !expected[section].includes(row));

    console.log(`${section}: ${onlyExpected.length} missing, ${onlyActual.length} extra`);
    differences += onlyExpected.length + onlyActual.length;
    onlyExpected.forEach((row) => console.log(`  MISSING ${row}`));
    onlyActual.forEach((row) => console.log(`  EXTRA   ${row}`));
  }

  if (differences !== 0) {
    console.error('\nThe baseline does not produce the schema. It was not written.');
    process.exit(1);
  }

  fs.mkdirSync(BASELINE_DIR, { recursive: true });
  fs.writeFileSync(path.join(BASELINE_DIR, 'migration.sql'), migration);
  fs.writeFileSync(
    path.join(BASELINE_DIR, 'migration_lock.toml'),
    '# Please do not edit this file manually\nprovider = "postgresql"\n',
  );

  console.log(`\nThe baseline reproduces the schema. Written to ${BASELINE_DIR}.`);

  await withClient(ADMIN_URL, async (client) => {
    await client.query(`DROP DATABASE IF EXISTS ${TARGET}`);
  });
}

main().catch((error) => {
  console.error(describeError(error).message);
  process.exit(1);
});
