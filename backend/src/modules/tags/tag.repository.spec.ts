import { describe, expect, it } from 'vitest';
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from 'kysely';
import type { Database } from '../../db/types';
import { insertTagQuery } from './tag.repository';

/**
 * The insert for a new tag.
 *
 * The rule under test is the conflict target. The unique index on a tag's
 * slug is partial: a slug is unique among the *live* tags, so a
 * soft-deleted tag does not stop the name being used again. Postgres
 * matches a conflict target against an index by its columns and its
 * predicate, so the target has to carry the predicate as well.
 *
 * Without it there is no index to infer, and the insert fails with "there
 * is no unique or exclusion constraint matching the ON CONFLICT
 * specification": a 500 for a tag the author simply typed. That is not a
 * type error and not a unit-testable behaviour, so the SQL is compiled and
 * read.
 */

const db = new Kysely<Database>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (instance) => new PostgresIntrospector(instance),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
});

const USER_ID = '11111111-1111-4111-8111-111111111111';

function compiledSql(): string {
  return insertTagQuery(
    db,
    {
      slug: 'connection-pool',
      display_name: 'Connection Pool',
      kind: 'freeform',
      is_canonical: false,
    },
    USER_ID,
  )
    .compile()
    .sql.replace(/\s+/g, ' ')
    .trim();
}

describe('the insert for a new tag', () => {
  it('names the index predicate in the conflict target', () => {
    expect(compiledSql()).toContain(
      'on conflict ("slug") where "deleted_at" is null do nothing',
    );
  });

  it('does not conflict on the slug alone', () => {
    // A plain `on conflict ("slug")` has no index to infer, because the
    // index is partial.
    expect(compiledSql()).not.toContain('on conflict ("slug") do nothing');
  });

  it('stamps the row with the writer', () => {
    expect(compiledSql()).toContain('"created_by"');
  });
});
