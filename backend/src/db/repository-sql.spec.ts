import { describe, expect, it } from 'vitest';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  RecordingAdapterFactory,
  type RecordedStatement,
} from '../common/testing/prisma-recorder';
import type { AuthenticatedUser } from '../common/authenticated-user';
import { ArticleRepository } from '../modules/articles/article.repository';
import { AnalyticsRepository } from '../modules/analytics/analytics.repository';
import { ClientAccessRepository } from '../modules/admin/client-access.repository';
import { IdentityRepository } from '../modules/auth/identity.repository';

/**
 * The SQL the repositories actually write.
 *
 * Three of the rules in this system are enforced by the shape of a
 * query rather than by a line of TypeScript: which columns a write
 * touches, whose rows a read returns, and where a grant says it came
 * from. None of them is visible in the source, because the source says
 * which method was called, not what the statement looks like.
 *
 * So the statements are read. The repositories are the real ones, over a
 * driver adapter that records what it is asked to run and answers with
 * no rows, and it needs no database.
 */

/**
 * A client over a driver adapter that records.
 */
function recording() {
  const recorder = new RecordingAdapterFactory();
  const db = new PrismaClient({ adapter: recorder });

  /** The statement that mentions the table, and not the session setup. */
  const statementAbout = (table: string): RecordedStatement => {
    const found = recorder.matching(table).filter((sql) => !sql.sql.includes('set_config'));

    expect(found.length).toBeGreaterThan(0);

    return found[found.length - 1]!;
  };

  /** The values that statement was given. */
  const parametersAbout = (table: string): unknown[] => statementAbout(table).parameters;

  return { db, recorder, statementAbout, parametersAbout };
}

/**
 * The assignments a statement makes to a row.
 *
 * Prisma's `update` and `upsert` both end in a `RETURNING` clause that
 * names every column of the row, so the whole statement says more than
 * the write did. The rules below are about the write, so the write is
 * what is read: the assignments, and not the clause that follows them.
 *
 * The `SET` of an upsert is the one under `ON CONFLICT`, which is the
 * part that rewrites a row that is already there.
 */
function assignments(sql: string): string {
  const afterSet = sql.slice(sql.lastIndexOf(' SET ') + ' SET '.length);

  return afterSet.replace(/ WHERE .*$/s, '').replace(/ RETURNING .*$/s, '');
}

/**
 * The value a statement bound to a column.
 *
 * The rule is about the value that goes into the column, not about the
 * column being named, so the placeholder in the clause is followed back
 * to the parameter it stands for.
 */
function boundValue(statement: RecordedStatement, clause: string, column: string): unknown {
  const placeholder = clause.match(new RegExp(`"${column}" = \\$([0-9]+)`))?.[1];

  expect(placeholder).toBeDefined();

  return statement.parameters[Number(placeholder) - 1];
}

/**
 * Run a write and let the recorder's answer be what it is.
 *
 * The recorder answers every query with no rows, and a write that
 * returns the row it wrote is told by Prisma that no record was found
 * (`P2025`). The statement was recorded before the answer was read, so
 * the rule the test is about can still be checked: only the answer is
 * missing, not the statement.
 */
async function write(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    const lostTheRow =
      error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';

    if (!lostTheRow) {
      throw error;
    }
  }
}

const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'curator@iqz.test',
  displayName: 'Curator',
  role: 'editor',
  clientIds: [],
};

describe('the write columns of an article', () => {
  /**
   * The rule: a demotion does not touch the publication record.
   *
   * The transition out of circulation used to write `published_at = null`
   * and `published_by = null`, because the columns were written
   * unconditionally with a fallback. Marking an article outdated or
   * archiving it erased the record of when it was published and by whom,
   * and every list that shows the publication date then reported the
   * article as never having been published.
   *
   * The demotion does not undo the publication, so it does not clear the
   * record of it.
   */
  it('leaves the publication columns alone when none is supplied', async () => {
    const { db, statementAbout } = recording();

    await write(() => new ArticleRepository(db).setStatus(user, 'a1', 'outdated'));

    const sql = assignments(statementAbout('articles').sql);

    expect(sql).not.toContain('published_at');
    expect(sql).not.toContain('published_by');
    expect(sql).toContain('status');
  });

  it('writes the publication columns when one is supplied', async () => {
    const { db, statementAbout } = recording();

    await write(() =>
      new ArticleRepository(db).setStatus(user, 'a1', 'published', {
        at: new Date('2026-03-01T00:00:00Z'),
        by: 'u1',
      }),
    );

    const sql = assignments(statementAbout('articles').sql);

    expect(sql).toContain('published_at');
    expect(sql).toContain('published_by');
  });
});

describe('the rows a search-history read returns', () => {
  /**
   * The rule: the list of my searches is mine.
   *
   * The policy on `search_queries` admits an administrator to every row,
   * because the unmet-demand dashboard needs them. The `/me` route is
   * not that dashboard, and it used to return every row in the table to
   * an administrator, with no audit record, because the filter that
   * makes it the caller's own was missing.
   */
  it('filters on the owner', async () => {
    const { db, statementAbout } = recording();

    await new AnalyticsRepository(db).mySearches(user, 25);

    const statement = statementAbout('search_queries');
    const sql = statement.sql;

    expect(sql).toContain('created_by');

    // The filter is on the caller's own rows, so the value it is given
    // is the caller's id and not a constant.
    const placeholder = sql.match(/created_by" = \$([0-9]+)/)?.[1];

    expect(placeholder).toBeDefined();
    expect(statement.parameters[Number(placeholder) - 1]).toBe(user.id);
  });
});

describe('the provenance of a client grant', () => {
  /**
   * The rule: the source of a grant says who owns it.
   *
   * The primary key is `(user_id, client_id)`, so an upsert on conflict
   * keeps whatever source the row already had. A grant an administrator
   * made by hand and then revoked kept `source = 'keycloak'`, and the
   * reconciliation revoked it on the next sign-in: the administrator's
   * grant disappeared within the minute, under a rule that exists to
   * revoke the identity provider's grants.
   *
   * The same defect in the other direction made a group grant permanent:
   * it was revived as `manual`, and the reconciliation never revokes a
   * manual grant.
   */
  it('records a hand-made grant as manual, even on an existing row', async () => {
    const { db, statementAbout } = recording();

    await new ClientAccessRepository(db).grant(user, 'u2', 'c1');

    const statement = statementAbout('user_client_access');
    const sql = statement.sql;

    // The write is an upsert, so the existing row is rewritten rather
    // than left as it was.
    expect(sql).toContain('ON CONFLICT');

    const update = assignments(sql);

    // The source is set on conflict, not only on insert.
    expect(update).toContain('"source" =');
    expect(boundValue(statement, update, 'source')).toBe('manual');
  });

  it('keeps a manual grant manual when a group revives it', async () => {
    const { db, statementAbout } = recording();

    await new IdentityRepository(db).grantFromGroup('u2', 'c1');

    const statement = statementAbout('user_client_access');
    const sql = statement.sql;

    expect(sql).toContain('DO UPDATE SET');

    const update = assignments(sql);

    // The rule: a manual grant stays manual, and anything else becomes
    // a group grant. The expression is in the statement itself, because
    // it is a comparison against the existing row and not a value.
    expect(update).toContain("user_client_access.source = 'manual'");
    expect(update).toContain("THEN 'manual'");
    expect(update).toContain("ELSE 'keycloak'");

    // The row that is written is a group grant, so the source it is
    // given is the identity provider's.
    expect(sql).toMatch(/VALUES \([^)]*'keycloak'/);
  });
});
