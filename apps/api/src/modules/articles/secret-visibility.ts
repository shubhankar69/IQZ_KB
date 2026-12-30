import { sql, type ExpressionBuilder, type RawBuilder } from 'kysely';
import { canCurate } from '@iqz-kb/shared';
import type { Database } from '../../db/types';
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
 * The clause, for a query written as raw SQL.
 *
 * The alias is the table's name in that query: `a` in the search and in
 * the related-article query, `articles` where the query is built with the
 * query builder. It goes through `sql.id` rather than into the template
 * as text, so it is quoted as an identifier and cannot be anything else.
 */
export function secretScopeSql(
  user: AuthenticatedUser,
  alias: 'a' | 'articles',
): RawBuilder<unknown> {
  return sql`(${sql.id(alias, 'classification')} <> 'secret' OR ${sql.id(alias, 'created_by')} = ${user.id}::uuid)`;
}

/**
 * The clause, for a query built with the query builder.
 *
 * The same disjunction as above, in the builder's own terms, so that a
 * query over the articles table can carry it without dropping to raw
 * SQL.
 */
export function secretScopePredicate(user: AuthenticatedUser) {
  return (eb: ExpressionBuilder<Database, 'articles'>) =>
    eb.or([
      eb('classification', '!=', 'secret'),
      eb('created_by', '=', user.id),
    ]);
}
