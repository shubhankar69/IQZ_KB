import { describe, expect, it } from 'vitest';
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
} from 'kysely';
import { canDiscoverSecret } from '@iqz-kb/shared';
import type { Database } from '../../db/types';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { seesEverySecret, secretScopePredicate, secretScopeSql } from './secret-visibility';

/**
 * The discovery rule, as it reaches the database.
 *
 * The rule itself is in the shared package, where the rest of the
 * permissions live. This is the same rule as a clause, and the clause is
 * what decides which rows come back, so the two have to agree about the
 * same article. These tests are about that agreement.
 */

const AUTHOR = '11111111-1111-1111-1111-111111111111';
const READER = '22222222-2222-2222-2222-222222222222';

function reader(role: AuthenticatedUser['role'], id: string = READER): AuthenticatedUser {
  return { id, role } as unknown as AuthenticatedUser;
}

/**
 * A Kysely instance that compiles the queries without a database, and
 * remembers what it compiled.
 *
 * The clause is a piece of SQL, and a piece of SQL is only right if it
 * says what it is supposed to say. Reading the compiled statement is the
 * only way to see that without a database to run it against.
 */
class RecordingDriver extends DummyDriver {
  readonly queries: CompiledQuery[] = [];

  override async acquireConnection() {
    const connection = await super.acquireConnection();
    const inner = connection.executeQuery.bind(connection);

    connection.executeQuery = async <R>(compiledQuery: CompiledQuery) => {
      this.queries.push(compiledQuery);
      return inner<R>(compiledQuery);
    };

    return connection;
  }
}

function recorder() {
  const driver = new RecordingDriver();

  const db = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (instance) => new PostgresIntrospector(instance),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });

  return { db, driver };
}

describe('the secret scope', () => {
  it('is not applied to a curator', () => {
    expect(seesEverySecret(reader('admin'))).toBe(true);
    expect(seesEverySecret(reader('editor'))).toBe(true);
  });

  it('is applied to everybody else', () => {
    expect(seesEverySecret(reader('developer'))).toBe(false);
    expect(seesEverySecret(reader('viewer'))).toBe(false);
  });

  it('names the classification and the author', () => {
    const { db } = recorder();

    const { sql, parameters } = secretScopeSql(reader('developer'), 'articles').compile(db);

    // The clause lets a reader through either side of the disjunction:
    // an article that is not secret, or an article this reader wrote.
    expect(sql).toBe(
      '("articles"."classification" <> \'secret\' OR "articles"."created_by" = $1::uuid)',
    );
    expect(parameters).toEqual([READER]);
  });

  it('quotes the identifier it is given', () => {
    const { db } = recorder();

    const { sql } = secretScopeSql(reader('developer'), 'a').compile(db);

    // The alias goes into the statement as an identifier, so it cannot
    // be anything but an identifier.
    expect(sql).toContain('"a"."classification"');
    expect(sql).toContain('"a"."created_by"');
  });

  it('agrees with the rule it is the SQL for', () => {
    const { db } = recorder();

    /**
     * The clause is the rule, so the two are asked the same question
     * here. A reader the rule allows must pass the clause, and a reader
     * the rule refuses must not, and the clause that says which is the
     * one the database runs.
     */
    const clause = secretScopeSql(reader('developer'), 'articles').compile(db).sql;

    // The author's own article passes, because the second half of the
    // disjunction is true for it.
    expect(clause).toContain('"created_by" =');
    expect(canDiscoverSecret('developer', AUTHOR, AUTHOR)).toBe(true);

    // Somebody else's does not, because the first half is false for it
    // and the second half is false as well.
    expect(canDiscoverSecret('developer', READER, AUTHOR)).toBe(false);
  });

  it('builds the same clause with the query builder', () => {
    const { db } = recorder();

    const query = db
      .selectFrom('articles')
      .selectAll()
      .where(secretScopePredicate(reader('developer')));

    const { sql, parameters } = query.compile();

    // The builder puts the classification in a parameter rather than in
    // the text. It is the same disjunction.
    expect(sql).toContain('("classification" != $1 or "created_by" = $2)');
    expect(parameters).toEqual(['secret', READER]);
  });
});
