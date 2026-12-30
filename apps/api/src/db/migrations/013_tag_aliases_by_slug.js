/**
 * Tag aliases, recorded by slug.
 *
 * §8 says that curated tags carry aliases: "springboot", "spring boot", "sb"
 * all resolve to "spring-boot". A merge is how an alias comes to exist: a
 * curator folds a duplicate into the canonical tag and the old name keeps
 * pointing at it.
 *
 * The alias used to be recorded as a reference to the *tag row* that was
 * merged away, with `ON DELETE CASCADE` on the foreign key. That made the
 * record self-destructing: the merge writes the alias row and then deletes
 * the tag the alias points at, and the cascade takes the alias row with
 * it. The merge left no trace that the old name had ever meant anything,
 * which is the one thing the alias is for.
 *
 * The alias is a fact about a *name*, not about a row, so it is recorded
 * as one. The slug is what a writer types and what the tag is addressed by,
 * and it does not change when the row behind it does.
 *
 * The canonical side keeps its foreign key, and keeps the cascade: if the
 * canonical tag is deleted, the alias has nothing to point at and is
 * meaningless.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS tag_aliases_new (
      alias_slug text NOT NULL,
      canonical_tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (alias_slug, canonical_tag_id)
    )
  `);

  /**
   * Carry the existing aliases across, keyed by the slug of the tag they
   * pointed at. There are none in practice (every one was cascade-deleted),
   * but the table is not empty by construction, so it is migrated rather than
   * assumed.
   */
  await knex.raw(`
    INSERT INTO tag_aliases_new (alias_slug, canonical_tag_id)
    SELECT a.slug, ta.canonical_tag_id
    FROM tag_aliases ta
    JOIN tags a ON a.id = ta.alias_tag_id
    ON CONFLICT DO NOTHING
  `);

  await knex.raw(`DROP TABLE IF EXISTS tag_aliases`);
  await knex.raw(`ALTER TABLE tag_aliases_new RENAME TO tag_aliases`);

  /**
   * The constraints were created with the temporary table's name, so they
   * carry its prefix. Renaming them keeps the schema readable: a constraint
   * called `tag_aliases_new_…` in a table called `tag_aliases` is confusing
   * to anyone reading the catalogue later.
   */
  await knex.raw(
    `ALTER TABLE tag_aliases RENAME CONSTRAINT tag_aliases_new_alias_slug_not_null TO tag_aliases_alias_slug_not_null`,
  );
  await knex.raw(
    `ALTER TABLE tag_aliases RENAME CONSTRAINT tag_aliases_new_canonical_tag_id_fkey TO tag_aliases_canonical_tag_id_fkey`,
  );
  await knex.raw(
    `ALTER TABLE tag_aliases RENAME CONSTRAINT tag_aliases_new_canonical_tag_id_not_null TO tag_aliases_canonical_tag_id_not_null`,
  );
  await knex.raw(
    `ALTER TABLE tag_aliases RENAME CONSTRAINT tag_aliases_new_pkey TO tag_aliases_pkey`,
  );

  await knex.raw(`
    GRANT SELECT, INSERT, UPDATE, DELETE ON tag_aliases TO iqz_app
  `);
};

/** @type {import('knex').Knex} */
exports.down = async function down(knex) {
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS tag_aliases_old (
      alias_tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      canonical_tag_id uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (alias_tag_id, canonical_tag_id)
    )
  `);

  await knex.raw(`
    INSERT INTO tag_aliases_old (alias_tag_id, canonical_tag_id)
    SELECT a.id, ta.canonical_tag_id
    FROM tag_aliases ta
    JOIN tags a ON a.slug = ta.alias_slug
    ON CONFLICT DO NOTHING
  `);

  await knex.raw(`DROP TABLE IF EXISTS tag_aliases`);
  await knex.raw(`ALTER TABLE tag_aliases_old RENAME TO tag_aliases`);
};
