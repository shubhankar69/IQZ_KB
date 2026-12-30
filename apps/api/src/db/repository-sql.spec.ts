import { describe, expect, it } from 'vitest';
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
} from 'kysely';
import type { Database } from './types';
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
 * So the statements are compiled and read. The repositories are the real
 * ones, over a driver that records what it is asked to run and answers
 * with no rows. It is the same trick the search uses
 * (`search-query.spec.ts`), and it needs no database.
 */

/**
 * A driver that records the statements it is given.
 */
class RecordingDriver extends DummyDriver {
  readonly statements: string[] = [];
  readonly parameters: unknown[][] = [];

  override async acquireConnection() {
    return {
      executeQuery: async (query: CompiledQuery) => {
        this.statements.push(query.sql.replace(/\s+/g, ' ').trim());
        this.parameters.push([...query.parameters]);
        return { rows: [] };
      },
      streamQuery: async function* () {
        // Nothing streams.
      },
    };
  }
}

function recording() {
  const driver = new RecordingDriver();

  const db = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (instance) => new PostgresIntrospector(instance),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });

  /** The statement that mentions the table, and not the session setup. */
  const statementAbout = (table: string): string => {
    const found = driver.statements.filter(
      (sql) => sql.includes(`"${table}"`) && !sql.includes('set_config'),
    );

    expect(found.length).toBeGreaterThan(0);

    return found[found.length - 1]!;
  };

  /** The values that statement was given. */
  const parametersAbout = (table: string): unknown[] => {
    const index = driver.statements.lastIndexOf(statementAbout(table));

    return driver.parameters[index] ?? [];
  };

  return { db, statements: driver.statements, statementAbout, parametersAbout };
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

    await new ArticleRepository(db).setStatus(user, 'a1', 'outdated');

    const sql = statementAbout('articles');

    expect(sql).not.toContain('published_at');
    expect(sql).not.toContain('published_by');
    expect(sql).toContain('status');
  });

  it('writes the publication columns when one is supplied', async () => {
    const { db, statementAbout } = recording();

    await new ArticleRepository(db).setStatus(user, 'a1', 'published', {
      at: new Date('2026-03-01T00:00:00Z'),
      by: 'u1',
    });

    const sql = statementAbout('articles');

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

    const sql = statementAbout('search_queries');

    expect(sql).toContain('created_by');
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
    const { db, statementAbout, parametersAbout } = recording();

    await new ClientAccessRepository(db).grant(user, 'u2', 'c1');

    const sql = statementAbout('user_client_access');

    // The source is set on conflict, not only on insert.
    expect(sql).toMatch(/do update set .*"source" = /);
    expect(parametersAbout('user_client_access')).toContain('manual');
  });

  it('keeps a manual grant manual when a group revives it', async () => {
    const { db, statementAbout, parametersAbout } = recording();

    await new IdentityRepository(db).grantFromGroup('u2', 'c1');

    const sql = statementAbout('user_client_access');

    expect(sql).toMatch(/do update set .*"source" = /);

    // The rule: a manual grant stays manual, and anything else becomes
    // a group grant. The expression is in the statement itself, because
    // it is a comparison against the existing row and not a value.
    expect(sql).toContain("'manual'");
    expect(sql).toContain("'keycloak'");
    expect(parametersAbout('user_client_access')).toContain('keycloak');
  });
});
