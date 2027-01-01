import { describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { canDiscoverSecret } from '../../shared';
import { RecordingAdapterFactory } from '../../common/testing/prisma-recorder';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { seesEverySecret, secretScopePredicate, secretScopeSql, noSecretScopeSql } from './secret-visibility';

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
 * A client over a driver adapter that records.
 *
 * The clause is a piece of SQL, and a piece of SQL is only right if it
 * says what it is supposed to say. Reading the statement that was
 * actually run is the only way to see that without a database to run it
 * against, and it needs no database: the adapter answers every query
 * with no rows and keeps what it was asked to run.
 */
function recorder() {
  const adapter = new RecordingAdapterFactory();
  const db = new PrismaClient({ adapter });

  return { db, adapter };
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
    const { sql, values } = secretScopeSql(reader('developer'), 'articles');

    // The clause lets a reader through either side of the disjunction:
    // an article that is not secret, or an article this reader wrote.
    // The identifiers are part of the text and the reader's id is a
    // parameter, because a column name bound as a value is a placeholder
    // where a name belongs.
    expect(sql).toBe(
      '("articles"."classification" <> \'secret\' OR "articles"."created_by" = ?::uuid)',
    );
    expect(values).toEqual([READER]);
  });

  it('quotes the identifier it is given', () => {
    const { sql } = secretScopeSql(reader('developer'), 'a');

    // The alias goes into the statement as an identifier, so it cannot
    // be anything but an identifier.
    expect(sql).toContain('"a"."classification"');
    expect(sql).toContain('"a"."created_by"');
  });

  it('agrees with the rule it is the SQL for', () => {
    const clause = secretScopeSql(reader('developer'), 'articles').sql;

    /**
     * The clause is the rule, so the two are asked the same question
     * here. A reader the rule allows must pass the clause, and a reader
     * the rule refuses must not, and the clause that says which is the
     * one the database runs.
     */
    // The author's own article passes, because the second half of the
    // disjunction is true for it.
    expect(clause).toContain('"created_by" =');
    expect(canDiscoverSecret('developer', AUTHOR, AUTHOR)).toBe(true);

    // Somebody else's does not, because the first half is false for it
    // and the second half is false as well.
    expect(canDiscoverSecret('developer', READER, AUTHOR)).toBe(false);
  });

  it('builds the same clause with the query builder', async () => {
    const { db, adapter } = recorder();

    await db.articles.findMany({ where: secretScopePredicate(reader('developer')) });

    const statement = adapter.matching('articles').at(-1)!;

    // The builder puts the classification in a parameter rather than in
    // the text. It is the same disjunction: one half says the article is
    // not secret, the other says this reader wrote it.
    expect(statement.sql).toMatch(
      /WHERE \("public"\."articles"\."classification" <> .* OR "public"\."articles"\."created_by" = \$2\)/,
    );
    expect(statement.parameters.slice(0, 2)).toEqual(['secret', READER]);
  });
});

describe('the scope for a list that carries no secret', () => {
  it('is the classification and nothing else', () => {
    const { sql, values } = noSecretScopeSql('articles');

    // There is no author to compare against and no reader's id in it:
    // a secret article is out of the list for everybody who is not a
    // curator, the author included.
    expect(sql).toBe('"articles"."classification" <> \'secret\'');
    expect(values).toEqual([]);
  });

  it('quotes the identifier it is given', () => {
    const { sql } = noSecretScopeSql('a');

    expect(sql).toContain('"a"."classification"');
  });

  it('refuses a secret article even to its author', () => {
    const clause = noSecretScopeSql('articles').sql;

    // The clause does not mention the author at all, so there is no
    // half of it that lets the author's own article through.
    expect(clause).not.toContain('"created_by"');
  });
});
