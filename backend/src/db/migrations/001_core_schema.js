/**
 * Core schema.
 *
 * Migrations run as the owner role (iqz_admin, a superuser). The application
 * connects as iqz_app, which owns nothing, so Row Level Security policies
 * apply to every application query. That separation is deliberate: a missing
 * WHERE clause in application code cannot leak another client's article.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw('CREATE EXTENSION IF NOT EXISTS pg_trgm');

  await knex.raw(`CREATE TYPE article_scope AS ENUM ('general','client','project')`);
  await knex.raw(`CREATE TYPE article_status AS ENUM ('draft','published','outdated','archived')`);
  await knex.raw(`
    CREATE TYPE data_classification AS ENUM (
      'general_knowledge','client_internal','client_confidential','secret'
    )
  `);
  await knex.raw(`
    CREATE TYPE tag_kind AS ENUM (
      'technology','category','error_code','environment','layer','freeform'
    )
  `);
  await knex.raw(`
    CREATE TYPE verification_outcome AS ENUM ('worked','did_not_work','different_cause')
  `);

  await knex.schema.createTable('users', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.text('keycloak_sub').notNullable().unique();
    t.text('email').notNullable().unique();
    t.text('display_name').notNullable();
    t.text('role').notNullable().defaultTo('viewer');
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index('role');
  });

  await knex.schema.createTable('clients', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.text('slug').notNullable().unique();
    t.text('name').notNullable();
    t.text('description').notNullable().defaultTo('');
    t.boolean('is_active').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.schema.createTable('projects', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('client_id').notNullable().references('id').inTable('clients').onDelete('CASCADE');
    t.text('slug').notNullable();
    t.text('name').notNullable();
    t.text('description').notNullable().defaultTo('');
    t.text('repo_url');
    t.specificType('tech_stack', 'text[]').notNullable().defaultTo('{}');
    t.text('status').notNullable().defaultTo('active');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['client_id', 'slug']);
    t.index('client_id');
  });

  await knex.schema.createTable('user_client_access', (t) => {
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.uuid('client_id').notNullable().references('id').inTable('clients').onDelete('CASCADE');
    // 'keycloak' grants are reconciled from identity-provider groups and are
    // removed when the group is revoked. 'manual' grants are left alone.
    t.text('source').notNullable().defaultTo('keycloak');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.primary(['user_id', 'client_id']);
    t.index('client_id');
  });

  await knex.schema.createTable('articles', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.text('slug').notNullable().unique();
    t.text('title').notNullable();
    t.text('symptom').notNullable().defaultTo('');
    t.text('error_signature').notNullable().defaultTo('');
    t.text('error_fingerprint');
    t.text('root_cause').notNullable().defaultTo('');
    t.text('solution_md').notNullable().defaultTo('');
    t.text('code_text').notNullable().defaultTo('');
    t.specificType('scope', 'article_scope').notNullable();
    t.specificType('classification', 'data_classification').notNullable().defaultTo('client_internal');
    t.uuid('client_id').references('id').inTable('clients').onDelete('CASCADE');
    t.uuid('project_id').references('id').inTable('projects').onDelete('CASCADE');
    t.text('version_scope');
    t.specificType('status', 'article_status').notNullable().defaultTo('draft');
    t.uuid('duplicate_of_id').references('id').inTable('articles').onDelete('SET NULL');
    t.uuid('superseded_by_id').references('id').inTable('articles').onDelete('SET NULL');
    t.uuid('author_id').notNullable().references('id').inTable('users');
    t.uuid('published_by').references('id').inTable('users');
    t.timestamp('published_at', { useTz: true });
    t.integer('view_count').notNullable().defaultTo(0);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index('client_id');
    t.index('project_id');
    t.index('status');
    t.index('error_fingerprint');
  });

  // The single illegal-combination rule, enforced by the database rather
  // than by application code: a `general` scoped article may only hold
  // `general_knowledge` classification.
  await knex.raw(`
    ALTER TABLE articles ADD CONSTRAINT articles_scope_consistency CHECK (
      (scope = 'general' AND classification = 'general_knowledge'
         AND client_id IS NULL AND project_id IS NULL)
      OR (scope = 'client'  AND client_id IS NOT NULL)
      OR (scope = 'project' AND project_id IS NOT NULL)
    )
  `);

  await knex.schema.createTable('article_code_blocks', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('article_id').notNullable().references('id').inTable('articles').onDelete('CASCADE');
    t.integer('position').notNullable();
    t.text('language').notNullable().defaultTo('text');
    t.text('content').notNullable();
    t.text('content_hash').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['article_id', 'position']);
  });

  await knex.schema.createTable('attachments', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('article_id').notNullable().references('id').inTable('articles').onDelete('CASCADE');
    t.uuid('uploader_id').notNullable().references('id').inTable('users');
    t.text('filename').notNullable();
    t.text('mime_type').notNullable();
    t.bigInteger('size_bytes').notNullable();
    t.text('storage_key').notNullable().unique();
    t.text('checksum');
    t.text('extracted_text').notNullable().defaultTo('');
    t.specificType('classification', 'data_classification').notNullable().defaultTo('client_internal');
    t.text('scan_status').notNullable().defaultTo('pending');
    t.text('status').notNullable().defaultTo('pending');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index('article_id');
  });

  await knex.schema.createTable('verifications', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('article_id').notNullable().references('id').inTable('articles').onDelete('CASCADE');
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.specificType('outcome', 'verification_outcome').notNullable();
    t.text('note').notNullable().defaultTo('');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['article_id', 'user_id']);
  });

  await knex.schema.createTable('comments', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('article_id').notNullable().references('id').inTable('articles').onDelete('CASCADE');
    t.uuid('user_id').notNullable().references('id').inTable('users');
    t.uuid('parent_id').references('id').inTable('comments').onDelete('CASCADE');
    t.text('body_md').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index('article_id');
  });

  await knex.schema.createTable('article_revisions', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('article_id').notNullable().references('id').inTable('articles').onDelete('CASCADE');
    t.integer('revision').notNullable();
    t.specificType('snapshot', 'jsonb').notNullable();
    t.text('edit_summary').notNullable().defaultTo('');
    t.uuid('edited_by').notNullable().references('id').inTable('users');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(['article_id', 'revision']);
  });

  await knex.schema.createTable('bookmarks', (t) => {
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.uuid('article_id').notNullable().references('id').inTable('articles').onDelete('CASCADE');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.primary(['user_id', 'article_id']);
  });

  await knex.schema.createTable('tags', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.text('slug').notNullable().unique();
    t.text('display_name').notNullable();
    t.specificType('kind', 'tag_kind').notNullable().defaultTo('freeform');
    t.boolean('is_canonical').notNullable().defaultTo(false);
    t.uuid('created_by').references('id').inTable('users');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index('kind');
    t.index('is_canonical');
  });

  await knex.schema.createTable('tag_aliases', (t) => {
    t.uuid('alias_tag_id').notNullable().references('id').inTable('tags').onDelete('CASCADE');
    t.uuid('canonical_tag_id').notNullable().references('id').inTable('tags').onDelete('CASCADE');
    t.primary(['alias_tag_id', 'canonical_tag_id']);
  });

  await knex.schema.createTable('article_tags', (t) => {
    t.uuid('article_id').notNullable().references('id').inTable('articles').onDelete('CASCADE');
    t.uuid('tag_id').notNullable().references('id').inTable('tags').onDelete('CASCADE');
    t.text('source').notNullable().defaultTo('author');
    t.primary(['article_id', 'tag_id']);
    t.index('tag_id');
  });

  await knex.schema.createTable('search_queries', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('user_id').references('id').inTable('users').onDelete('SET NULL');
    t.text('raw_query').notNullable();
    t.text('normalized_query').notNullable();
    t.text('query_kind').notNullable().defaultTo('text');
    t.specificType('filters', 'jsonb').notNullable().defaultTo('{}');
    t.integer('result_count').notNullable().defaultTo(0);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index('result_count');
    t.index('normalized_query');
  });

  await knex.schema.createTable('article_impressions', (t) => {
    t.uuid('query_id').notNullable().references('id').inTable('search_queries').onDelete('CASCADE');
    t.uuid('article_id').notNullable().references('id').inTable('articles').onDelete('CASCADE');
    t.integer('position').notNullable();
    t.boolean('clicked').notNullable().defaultTo(false);
    t.primary(['query_id', 'article_id']);
  });

  await knex.schema.createTable('audit_log', (t) => {
    t.bigIncrements('id');
    t.uuid('actor_id').references('id').inTable('users');
    t.text('action').notNullable();
    t.text('entity_type').notNullable();
    t.uuid('entity_id');
    t.specificType('meta', 'jsonb').notNullable().defaultTo('{}');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['entity_type', 'entity_id']);
    t.index('created_at');
  });
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('audit_log');
  await knex.schema.dropTableIfExists('article_impressions');
  await knex.schema.dropTableIfExists('search_queries');
  await knex.schema.dropTableIfExists('article_tags');
  await knex.schema.dropTableIfExists('tag_aliases');
  await knex.schema.dropTableIfExists('tags');
  await knex.schema.dropTableIfExists('bookmarks');
  await knex.schema.dropTableIfExists('article_revisions');
  await knex.schema.dropTableIfExists('comments');
  await knex.schema.dropTableIfExists('verifications');
  await knex.schema.dropTableIfExists('attachments');
  await knex.schema.dropTableIfExists('article_code_blocks');
  await knex.schema.dropTableIfExists('articles');
  await knex.schema.dropTableIfExists('user_client_access');
  await knex.schema.dropTableIfExists('projects');
  await knex.schema.dropTableIfExists('clients');
  await knex.schema.dropTableIfExists('users');

  await knex.raw(`DROP TYPE IF EXISTS verification_outcome`);
  await knex.raw(`DROP TYPE IF EXISTS tag_kind`);
  await knex.raw(`DROP TYPE IF EXISTS data_classification`);
  await knex.raw(`DROP TYPE IF EXISTS article_status`);
  await knex.raw(`DROP TYPE IF EXISTS article_scope`);
};
