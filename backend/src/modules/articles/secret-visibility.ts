import { Prisma } from '@prisma/client';
import { canCurate } from '../../shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The SQL half of the discovery rule.
 *
 * The rule itself is `canDiscoverSecret` in the shared package, and this
 * module is the same rule written as a clause. The two have to agree,
 * because the clause is what actually decides which rows come back and
 * the function is what the rest of the system reasons about: a reader
 * who is told they may see a secret article and then finds it missing
 * from a search has been lied to by one of them.
 *
 * A curator sees every secret article, so the clause is not applied to
 * them at all. A clause that matches every row is a cost with no
 * purpose, and it would also put the rule in front of the reader's eyes
 * in the query plan for no reason.
 *
 * Everybody else sees the secret articles they wrote and nothing else.
 * The clause is written so that the non-secret articles are unaffected:
 * the condition is a disjunction, not a conjunction, so an ordinary
 * article is in the result set whatever the reader is.
 *
 * The column the clause compares against is `created_by`, which is the
 * author. The table called it `author_id` until migration 015 renamed it
 * to join the audit columns every other table carries.
 */

/** Whether this reader may discover every secret article. */
export function seesEverySecret(user: AuthenticatedUser): boolean {
  return canCurate(user.role);
}

/**
 * The quoted alias of a table, for a clause written as raw SQL.
 *
 * The alias is the table's name in that query: `a` in the search and in
 * the related-article query, `articles` where the query is built with the
 * query builder. It is one of two fixed strings, so it is quoted here
 * rather than carried into the template as text, and a query that names
 * it cannot be anything else.
 *
 * The columns are quoted with it, so that the clause names the same
 * identifiers the rest of the query does.
 */
const ALIASES = {
  a: {
    table: '"a"',
    classification: '"a"."classification"',
    created_by: '"a"."created_by"',
  },
  articles: {
    table: '"articles"',
    classification: '"articles"."classification"',
    created_by: '"articles"."created_by"',
  },
} as const;

/**
 * The clause, for a query written as raw SQL.
 *
 * It is a fragment rather than a whole statement, so it can be dropped
 * into a `WHERE` that has other conditions in it.
 *
 * The identifiers go in as raw SQL and not as parameters. A string put
 * into a `Prisma.sql` template is bound as a value, and a column name
 * bound as a value is a placeholder where a name belongs.
 */
export function secretScopeSql(
  user: AuthenticatedUser,
  alias: keyof typeof ALIASES,
): Prisma.Sql {
  const identifiers = ALIASES[alias];

  return Prisma.sql`(${Prisma.raw(identifiers.classification)} <> 'secret' OR ${Prisma.raw(identifiers.created_by)} = ${user.id}::uuid)`;
}

/**
 * The clause, for a query built with the query builder.
 *
 * The same disjunction as above, in the builder's own terms, so that a
 * query over the articles table can carry it without dropping to raw
 * SQL.
 */
export function secretScopePredicate(user: AuthenticatedUser): Prisma.articlesWhereInput {
  return {
    OR: [{ classification: { not: 'secret' } }, { created_by: user.id }],
  };
}

/**
 * The clause for a list that carries no secret article at all.
 *
 * The discovery rule above lets an author find their own secret
 * article, which is what the search and the duplicate check need: they
 * wrote it, and they have to be able to come back to it or to hear that
 * it already exists.
 *
 * A related list is not that. It is a list of *other* articles, offered
 * because they look like the one being read, and a secret article has
 * no place in it for anybody but a curator: the list is a way into more
 * of the knowledge base than the reader was shown, and a title is
 * enough to make that worth refusing. The author opens their own
 * article by its address.
 */
export function noSecretScopeSql(alias: keyof typeof ALIASES): Prisma.Sql {
  const identifiers = ALIASES[alias];

  return Prisma.sql`${Prisma.raw(identifiers.classification)} <> 'secret'`;
}
