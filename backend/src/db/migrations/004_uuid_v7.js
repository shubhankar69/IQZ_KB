/**
 * UUID v7 primary keys.
 *
 * PostgreSQL 16 has no built-in `uuidv7()` (that arrived in 18), so the
 * function is defined here. Time-ordered UUIDs keep index locality good on
 * the insert-heavy tables (`articles` in particular) because newly written
 * rows sort to the end of the index instead of scattering across it.
 *
 * The implementation mirrors the one used by the Restaurant platform so both
 * codebases behave identically.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
  await knex.raw(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);

  await knex.raw(`
    CREATE OR REPLACE FUNCTION uuid_generate_v7()
    RETURNS UUID AS $$
    DECLARE
        uuid_var UUID;
    BEGIN
        uuid_var := uuid_generate_v4();
        -- Set the version nibble to 7 and the variant bits to RFC 4122.
        RETURN encode(
            set_byte(
                set_byte(decode(replace(uuid_var::text, '-', ''), 'hex'), 6, (get_byte(decode(replace(uuid_var::text, '-', ''), 'hex'), 6) & 0x0F) | 0x70),
                8,
                (get_byte(decode(replace(uuid_var::text, '-', ''), 'hex'), 8) & 0x3F) | 0x80
            ),
            'hex'
        )::UUID;
    END;
    $$ LANGUAGE plpgsql IMMUTABLE;
  `);

  // Tables with a single `id uuid` primary key. The join tables have
  // composite primary keys and are left alone.
  const tables = [
    'users',
    'clients',
    'projects',
    'articles',
    'article_code_blocks',
    'attachments',
    'verifications',
    'comments',
    'article_revisions',
    'tags',
    'search_queries',
  ];

  for (const table of tables) {
    await knex.raw(
      `ALTER TABLE ${table} ALTER COLUMN id SET DEFAULT uuid_generate_v7()`,
    );
  }
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  const tables = [
    'users',
    'clients',
    'projects',
    'articles',
    'article_code_blocks',
    'attachments',
    'verifications',
    'comments',
    'article_revisions',
    'tags',
    'search_queries',
  ];

  for (const table of tables) {
    await knex.raw(`ALTER TABLE ${table} ALTER COLUMN id SET DEFAULT gen_random_uuid()`);
  }

  await knex.raw(`DROP FUNCTION IF EXISTS uuid_generate_v7()`);
};
