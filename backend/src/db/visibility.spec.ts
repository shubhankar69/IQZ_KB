import { describe, expect, it } from 'vitest';
import { Prisma, PrismaClient } from '@prisma/client';
import { RecordingAdapterFactory } from '../common/testing/prisma-recorder';
import type { AuthenticatedUser } from '../common/authenticated-user';
import {
  articleScope,
  articleScopeSql,
  clientScope,
  projectScope,
  seesEverything,
} from './visibility';

/**
 * The read rules, as they reach the database.
 *
 * The rules are the ones the Row Level Security policies used to say, and
 * the tests are about the same thing they were about there: that each role
 * gets the filter it should, and that the filter is the one the database
 * is actually asked for.
 */

const READER = '22222222-2222-2222-2222-222222222222';
const OTHER = '33333333-3333-3333-3333-333333333333';
const GRANTED = '44444444-4444-4444-4444-444444444444';
const OTHER_CLIENT = '55555555-5555-5555-5555-555555555555';

function reader(
  role: AuthenticatedUser['role'],
  clientIds: string[] = [],
  id: string = READER,
): AuthenticatedUser {
  return { id, role, clientIds } as unknown as AuthenticatedUser;
}

/**
 * A transaction that answers the share-link lookup with nothing.
 *
 * The lookup only happens for a request that carries a share token, and
 * these tests are about the roles rather than about the token, so the
 * transaction answers with no ids.
 */
function transaction(): Prisma.TransactionClient {
  return {
    $queryRaw: async () => [{ ids: [] }],
  } as unknown as Prisma.TransactionClient;
}

describe('the visibility rules', () => {
  it('gives everything to an administrator and an editor', () => {
    expect(seesEverything(reader('admin'))).toBe(true);
    expect(seesEverything(reader('editor'))).toBe(true);
  });

  it('gives nothing to a developer and a viewer', () => {
    expect(seesEverything(reader('developer'))).toBe(false);
    expect(seesEverything(reader('viewer'))).toBe(false);
  });

  it('scopes the clients to the granted ones', () => {
    // A curator sees every client, so there is no filter to apply.
    expect(clientScope(reader('editor'))).toEqual({});

    // Everybody else sees the clients they have been granted, and only
    // those.
    expect(clientScope(reader('developer', [GRANTED]))).toEqual({
      id: { in: [GRANTED] },
    });
  });

  it('scopes the projects to the clients they belong to', () => {
    expect(projectScope(reader('editor'))).toEqual({});

    expect(projectScope(reader('developer', [GRANTED]))).toEqual({
      client_id: { in: [GRANTED] },
    });
  });

  it('gives a reader with no grants no clients', () => {
    // An empty list is not "every client": it is no client at all, and a
    // filter that read it as "every client" would be the whole leak this
    // module exists to close.
    expect(clientScope(reader('developer', []))).toEqual({ id: { in: [] } });
  });
});

/**
 * The branches of a disjunction.
 *
 * Prisma's `OR` is either one condition or a list of them, so the list
 * has to be asked for rather than indexed into.
 */
function branches(scope: Prisma.articlesWhereInput): Prisma.articlesWhereInput[] {
  return Array.isArray(scope.OR) ? scope.OR : [];
}

/**
 * The branches of the disjunction inside the second half of the scope.
 */
function claims(scope: Prisma.articlesWhereInput): Prisma.articlesWhereInput[] {
  const second = branches(scope)[1];
  const and = Array.isArray(second?.AND) ? second.AND : [];
  const inner = and[1];

  return Array.isArray(inner?.OR) ? inner.OR : [];
}

describe('the article scope', () => {
  it('is empty for a curator', async () => {
    expect(await articleScope(transaction(), reader('editor'))).toEqual({});
    expect(await articleScope(transaction(), reader('admin'))).toEqual({});
  });

  it('lets a reader see their own articles in any status', async () => {
    const scope = await articleScope(transaction(), reader('developer', [GRANTED]));

    // The first half of the disjunction is the author's own articles,
    // whatever their status. A draft is invisible to everybody else, and
    // the author has to be able to see the one they are writing.
    expect(branches(scope)[0]).toEqual({ created_by: READER });
  });

  it('lets a reader see the articles in circulation they have a claim on', async () => {
    const scope = await articleScope(transaction(), reader('developer', [GRANTED]));

    // Only the published and the outdated ones.
    const second = branches(scope)[1];
    const and = Array.isArray(second?.AND) ? second.AND : [];
    expect(and[0]).toEqual({ status: { in: ['published', 'outdated'] } });

    const claimsOn = claims(scope);

    // An article that belongs to nobody is everybody's.
    expect(claimsOn[0]).toEqual({ client_id: null, project_id: null });

    // An article of a granted client is theirs.
    expect(claimsOn[1]).toEqual({ client_id: { in: [GRANTED] } });

    // An article of a project of a granted client is theirs.
    expect(claimsOn[2]).toEqual({ projects: { client_id: { in: [GRANTED] } } });
  });

  it('does not let a reader see the articles of a client they were not granted', async () => {
    const scope = await articleScope(transaction(), reader('developer', [GRANTED]));

    // The ungranted client is nowhere in the filter.
    expect(JSON.stringify(scope)).not.toContain(OTHER_CLIENT);
    expect(claims(scope)).toHaveLength(4);
  });

  it('lets a viewer see no article of somebody else', async () => {
    const scope = await articleScope(transaction(), reader('viewer', [GRANTED]));

    // A viewer cannot write, so they have no articles of their own. The
    // rule is the same one, though: the reader's own articles, and the
    // ones they have a claim on.
    expect(branches(scope)[0]).toEqual({ created_by: READER });
  });
});

describe('the article scope as raw SQL', () => {
  it('is true for a curator', () => {
    expect(articleScopeSql(reader('editor'), 'articles').sql).toBe('true');
    expect(articleScopeSql(reader('admin'), 'a').sql).toBe('true');
  });

  it('names the columns of the alias it is given', () => {
    const { sql } = articleScopeSql(reader('developer', [GRANTED]), 'a');

    expect(sql).toContain('"a"."created_by"');
    expect(sql).toContain('"a"."client_id"');
    expect(sql).toContain('"a"."project_id"');
    expect(sql).toContain('"a"."status"');
  });

  it('binds the reader as a parameter rather than as text', () => {
    const { sql, values } = articleScopeSql(reader('developer', [GRANTED]), 'articles');

    // A value bound as a value, an identifier quoted as an identifier.
    expect(sql).toContain('"articles"."created_by" = ?::uuid');

    // The granted client is named twice: once for the article's own
    // client and once for the projects of that client.
    expect(values).toEqual([READER, GRANTED, GRANTED]);
  });

  it('matches the rule the query builder applies', () => {
    const { sql } = articleScopeSql(reader('developer', [GRANTED]), 'articles');

    // The author's own articles, in any status.
    expect(sql).toContain('"articles"."created_by" = ?::uuid');

    // The published and the outdated ones.
    expect(sql).toContain("'published'::article_status");

    // The clients they have been granted, and the projects of those
    // clients.
    expect(sql).toContain('"articles"."client_id" IN');
    expect(sql).toContain('SELECT p.id FROM projects p');

    // The article a share link opens.
    expect(sql).toContain('app_shared_article_ids()');
  });

  it('matches nothing for a reader with no grants', () => {
    const { sql, values } = articleScopeSql(reader('developer', []), 'articles');

    // An empty list must not become "IN ()", which is not a statement
    // Postgres will parse, and it must not become "every client" either.
    expect(sql).not.toContain('IN ()');
    expect(sql).toContain('false');
    expect(values).toEqual([READER]);
  });
});

describe('the scope in a query', () => {
  it('is combined with AND rather than spread into the query', async () => {
    const adapter = new RecordingAdapterFactory();
    const db = new PrismaClient({ adapter });

    const scope = await articleScope(transaction(), reader('developer', [GRANTED]));

    await db.articles.findMany({
      where: { deleted_at: null, AND: [scope] },
    });

    const statement = adapter.matching('articles').at(-1)!;

    /**
     * The scope carries an `OR` of its own. Spread into the `where`, it
     * would overwrite the `OR` of the query it was spread into, and the
     * rule would quietly become a different one. Under `AND` it stands on
     * its own.
     */
    expect(statement.sql).toContain('"public"."articles"."deleted_at" IS NULL');
    expect(statement.sql).toContain('"public"."articles"."created_by"');
    expect(statement.sql).toContain('"public"."articles"."client_id"');
  });
});
