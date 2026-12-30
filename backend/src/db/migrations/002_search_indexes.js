/**
 * Search indexes.
 *
 * The two generated columns are the reason this system has zero index lag:
 * they recompute inside the same transaction as the write, so a freshly
 * published article is searchable immediately. There is no separate search
 * tier to fall behind.
 *
 * The split into two dictionaries matters:
 *   - `prose_tsv` uses the `english` configuration, so prose is stemmed and
 *     "connection" matches "connecting".
 *   - `code_tsv` uses the `simple` configuration, so identifiers survive
 *     intact. Stemming would mangle NullPointerException and
 *     SQLStateException into forms that no longer match what developers
 *     actually paste into the search box.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    ALTER TABLE articles ADD COLUMN prose_tsv tsvector
      GENERATED ALWAYS AS (
          setweight(to_tsvector('english', coalesce(title, '')),       'A')
       || setweight(to_tsvector('english', coalesce(symptom, '')),     'A')
       || setweight(to_tsvector('english', coalesce(root_cause, '')),  'B')
       || setweight(to_tsvector('english', coalesce(solution_md, '')), 'D')
      ) STORED
  `);

  await knex.raw(`
    ALTER TABLE articles ADD COLUMN code_tsv tsvector
      GENERATED ALWAYS AS (
          setweight(to_tsvector('simple', coalesce(error_signature, '')), 'C')
       || setweight(to_tsvector('simple', coalesce(code_text, '')),        'C')
      ) STORED
  `);

  await knex.raw(`CREATE INDEX articles_prose_tsv_idx ON articles USING gin (prose_tsv)`);
  await knex.raw(`CREATE INDEX articles_code_tsv_idx  ON articles USING gin (code_tsv)`);
  await knex.raw(`CREATE INDEX articles_title_trgm_idx ON articles USING gin (title gin_trgm_ops)`);
  await knex.raw(
    `CREATE INDEX articles_errsig_trgm_idx ON articles USING gin (error_signature gin_trgm_ops)`,
  );
  await knex.raw(
    `CREATE INDEX articles_fingerprint_idx ON articles (error_fingerprint)
     WHERE error_fingerprint IS NOT NULL`,
  );

  // Partial indexes over published rows only: the overwhelmingly common
  // access path.
  await knex.raw(
    `CREATE INDEX articles_published_client_idx ON articles (client_id)
     WHERE status = 'published'`,
  );
  await knex.raw(
    `CREATE INDEX articles_published_project_idx ON articles (project_id)
     WHERE status = 'published'`,
  );

  await knex.raw(
    `CREATE INDEX articles_status_updated_idx ON articles (status, updated_at DESC)`,
  );

  // Tag lookups drive the facet counts.
  await knex.raw(`CREATE INDEX article_tags_tag_idx ON article_tags (tag_id)`);

  // Unmet-demand dashboard: zero-result searches, most recent first.
  await knex.raw(
    `CREATE INDEX search_queries_unmet_idx ON search_queries (normalized_query, created_at DESC)
     WHERE result_count = 0`,
  );
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`DROP INDEX IF EXISTS search_queries_unmet_idx`);
  await knex.raw(`DROP INDEX IF EXISTS article_tags_tag_idx`);
  await knex.raw(`DROP INDEX IF EXISTS articles_status_updated_idx`);
  await knex.raw(`DROP INDEX IF EXISTS articles_published_project_idx`);
  await knex.raw(`DROP INDEX IF EXISTS articles_published_client_idx`);
  await knex.raw(`DROP INDEX IF EXISTS articles_fingerprint_idx`);
  await knex.raw(`DROP INDEX IF EXISTS articles_errsig_trgm_idx`);
  await knex.raw(`DROP INDEX IF EXISTS articles_title_trgm_idx`);
  await knex.raw(`DROP INDEX IF EXISTS articles_code_tsv_idx`);
  await knex.raw(`DROP INDEX IF EXISTS articles_prose_tsv_idx`);
  await knex.raw(`ALTER TABLE articles DROP COLUMN IF EXISTS code_tsv`);
  await knex.raw(`ALTER TABLE articles DROP COLUMN IF EXISTS prose_tsv`);
};
