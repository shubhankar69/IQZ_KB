import { Prisma } from '@prisma/client';
import { canCurate } from '../shared';
import { currentShareTokenHash } from '../common/share-token';
import type { AuthenticatedUser } from '../common/authenticated-user';

/**
 * The read rules, in the application.
 *
 * The rules used to live only in the database, as Row Level Security
 * policies on `clients`, `projects` and `articles`. A connection that
 * bypasses them - a superuser, or a role with `BYPASSRLS` - turned every
 * one of those policies off at once, and the read rules stopped being
 * enforced anywhere: a signed-in developer saw other people's drafts and
 * other clients' articles.
 *
 * So the rules were written down here, in the application, and every query
 * that reads a client, a project or an article carries them. The policies
 * have gone since as well (migration 002): they were a second copy of
 * rules that are already enforced, and a second copy is a copy that can
 * drift. The rule is in the query and nowhere else, and it is in the
 * query on purpose: the answer is the same whichever role the
 * application connects as.
 *
 * The rules are the ones the policies said:
 *
 * | Who | Can read |
 * |---|---|
 * | Admin, editor | Everything |
 * | Developer, viewer | Granted clients and their projects; their own articles in any status; published or outdated articles that have no client or project, belong to a granted client, or are opened by a share link |
 *
 * `secret` articles are a separate rule and are not part of this one: a
 * secret article is hidden from lists and searches unless the reader is
 * its author or a curator. That rule lives in
 * `modules/articles/secret-visibility.ts`, and the two are applied
 * together.
 */

/**
 * The statuses that are in circulation.
 *
 * A draft and an archived article are out of it. A reader who may not be
 * the author of an article sees it only once it is published, and an
 * outdated one is still in the base: it is marked as stale rather than
 * hidden.
 */
const IN_CIRCULATION = ['published', 'outdated'] as const;

/**
 * The clients this reader has been granted.
 *
 * The list is on the request, resolved from the database on every sign-in
 * and refreshed from the grants table, so it is the current answer rather
 * than the one the token carried.
 *
 * A reader with no list at all is a reader with no grants. That is the
 * safe direction for a missing value to fall in: a reader whose grants
 * could not be read sees nothing rather than everything.
 */
function grantedClients(user: AuthenticatedUser): string[] {
  return user.clientIds ?? [];
}

/**
 * Whether this reader sees every client, every project and every article.
 *
 * An administrator and an editor hold the whole knowledge base. An
 * editor curates it, so an article nobody else can reach is an article
 * an editor has to be able to reach.
 */
export function seesEverything(user: AuthenticatedUser): boolean {
  return canCurate(user.role);
}

/**
 * The clients this reader may see.
 *
 * Everything for an administrator or an editor, and the granted clients
 * for everybody else. An empty grant list means no clients at all, which
 * is what `in: []` says to the query builder.
 */
export function clientScope(user: AuthenticatedUser): Prisma.clientsWhereInput {
  if (seesEverything(user)) return {};

  return { id: { in: grantedClients(user) } };
}

/**
 * The projects this reader may see.
 *
 * A project belongs to a client, so a project is visible when its client
 * is: the granted clients for everybody else, and everything for an
 * administrator or an editor.
 */
export function projectScope(user: AuthenticatedUser): Prisma.projectsWhereInput {
  if (seesEverything(user)) return {};

  return { client_id: { in: grantedClients(user) } };
}

/**
 * The articles this reader may see.
 *
 * It is a disjunction of two things:
 *
 *   1. The reader's own articles, in any status. An author can always
 *      see the draft they are writing, and a draft is invisible to
 *      everybody else.
 *   2. The articles in circulation that the reader has some claim on:
 *      they belong to no client at all, they belong to a granted client,
 *      they belong to a project of a granted client, or a share link
 *      opened them.
 *
 * The scope is a single clause with an `OR` of its own, so it has to be
 * combined with `AND` rather than spread into another condition: a
 * spread would overwrite the `OR` and turn the rule into a different
 * one.
 *
 * ```ts
 * where: { deleted_at: null, AND: [await articleScope(tx, user)] }
 * ```
 *
 * The share link is the one part that needs the database: the token
 * travels in a header and is never stored, so the article it opens is
 * found through the hash of the token that the request carries.
 */
export async function articleScope(
  tx: Prisma.TransactionClient,
  user: AuthenticatedUser,
): Promise<Prisma.articlesWhereInput> {
  if (seesEverything(user)) return {};

  const shared = await sharedArticleIds(tx);
  const granted = grantedClients(user);

  return {
    OR: [
      { created_by: user.id },
      {
        AND: [
          { status: { in: [...IN_CIRCULATION] } },
          {
            OR: [
              /**
               * An article that belongs to nobody is everybody's.
               *
               * Cross-client knowledge is the point of a shared base, and
               * an article with no client and no project is exactly that.
               */
              { client_id: null, project_id: null },
              { client_id: { in: granted } },
              {
                /**
                 * An article under a project of a granted client.
                 *
                 * The project's client is what the reader has access to,
                 * so the project is named rather than the client.
                 */
                projects: { client_id: { in: granted } },
              },
              { id: { in: shared } },
            ],
          },
        ],
      },
    ],
  };
}

/**
 * The articles this reader may see, as a clause for a raw SQL query.
 *
 * The same rule as `articleScope`, written for a query that is not built
 * with the query builder. The two have to agree, because one of them
 * decides which rows the search returns and the other decides which rows
 * a duplicate check returns, and a reader who is shown an article by one
 * of them and not by the other has been told two different things.
 *
 * The alias is the table's name in that query, and it is one of a fixed
 * set, so the identifiers are quoted here rather than carried into the
 * template as text.
 */
export function articleScopeSql(user: AuthenticatedUser, alias: ArticleAlias): Prisma.Sql {
  if (seesEverything(user)) return Prisma.sql`true`;

  const identifiers = ALIASES[alias];
  const clients = grantedClients(user);
  const granted = uuidIn(identifiers.client_id, clients);

  /**
   * The projects of the granted clients.
   *
   * The project ids are looked up rather than the project rows, so the
   * clause stays a condition on the article's own columns and the plan
   * does not have to walk a join.
   */
  const grantedProjects =
    clients.length === 0
      ? Prisma.sql`false`
      : Prisma.sql`${Prisma.raw(identifiers.project_id)} IN (
          SELECT p.id FROM projects p
           WHERE p.client_id IN (${uuidList(clients)})
        )`;

  return Prisma.sql`(
    ${Prisma.raw(identifiers.created_by)} = ${user.id}::uuid
    OR (
      ${Prisma.raw(identifiers.status)} IN ('published'::article_status, 'outdated'::article_status)
      AND (
        (${Prisma.raw(identifiers.client_id)} IS NULL AND ${Prisma.raw(identifiers.project_id)} IS NULL)
        OR ${granted}
        OR ${grantedProjects}
        OR ${Prisma.raw(identifiers.id)} = ANY(app_shared_article_ids())
      )
    )
  )`;
}

/**
 * The ids of the articles the request's share link opens.
 *
 * The token itself never reaches the database: the request carries it in
 * a header, the application hashes it, and the hash is what is looked up.
 * A request without a token asks nothing, so the common case costs no
 * query at all.
 */
async function sharedArticleIds(tx: Prisma.TransactionClient): Promise<string[]> {
  if (!currentShareTokenHash()) return [];

  const rows = await tx.$queryRaw<{ ids: string[] }[]>`
    select coalesce(app_shared_article_ids(), '{}'::uuid[])::text[] as ids
  `;

  return rows[0]?.ids ?? [];
}

/**
 * A condition on a column being one of the granted clients.
 *
 * An empty list matches nothing, and it has to be written as `false`
 * rather than as `IN ()`, which is not a statement Postgres will parse.
 */
function uuidIn(column: string, ids: string[]): Prisma.Sql {
  if (ids.length === 0) return Prisma.sql`false`;

  return Prisma.sql`${Prisma.raw(column)} IN (${uuidList(ids)})`;
}

/**
 * The granted ids, as a list of uuids.
 *
 * The cast is on each element rather than on the list, because a list of
 * unknown parameters is a list of unknown type and Postgres will not
 * compare a `uuid` column with it.
 */
function uuidList(ids: string[]): Prisma.Sql {
  return Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`));
}

/**
 * The clients this reader may see, as a clause for a raw SQL query.
 *
 * The same rule as `clientScope`, for a query that is not built with the
 * query builder: the search's facet counts join the clients table, and a
 * facet that named a client the reader may not see would be a client
 * they learned about.
 */
export function clientScopeSql(user: AuthenticatedUser, alias: ClientAlias): Prisma.Sql {
  if (seesEverything(user)) return Prisma.sql`true`;

  const clients = grantedClients(user);
  if (clients.length === 0) return Prisma.sql`false`;

  return Prisma.sql`${Prisma.raw(CLIENT_ALIASES[alias])} IN (${uuidList(clients)})`;
}

/**
 * The projects this reader may see, as a clause for a raw SQL query.
 *
 * The same rule as `projectScope`: a project is visible when the client
 * it belongs to is.
 */
export function projectScopeSql(user: AuthenticatedUser, alias: ProjectAlias): Prisma.Sql {
  if (seesEverything(user)) return Prisma.sql`true`;

  const clients = grantedClients(user);
  if (clients.length === 0) return Prisma.sql`false`;

  return Prisma.sql`${Prisma.raw(PROJECT_ALIASES[alias])} IN (${uuidList(clients)})`;
}

/**
 * The tables the raw clause may be written against.
 *
 * The alias is the table's name in that query: `a` in the search and in
 * the related-article query, `articles` where the query is built with the
 * query builder. It is one of two fixed strings, so the columns are
 * quoted here rather than carried into the template as text, and a query
 * that names it cannot be anything else.
 */
const ALIASES = {
  a: {
    id: '"a"."id"',
    client_id: '"a"."client_id"',
    project_id: '"a"."project_id"',
    status: '"a"."status"',
    created_by: '"a"."created_by"',
  },
  articles: {
    id: '"articles"."id"',
    client_id: '"articles"."client_id"',
    project_id: '"articles"."project_id"',
    status: '"articles"."status"',
    created_by: '"articles"."created_by"',
  },
} as const;

/** The tables the raw clause may be written against. */
export type ArticleAlias = keyof typeof ALIASES;

/**
 * The client tables the raw clause may be written against.
 *
 * The column is the client's own id, which is what a join on it compares.
 */
const CLIENT_ALIASES = {
  c: '"c"."id"',
  clients: '"clients"."id"',
} as const;

/** The tables the raw client clause may be written against. */
export type ClientAlias = keyof typeof CLIENT_ALIASES;

/**
 * The project tables the raw clause may be written against.
 *
 * The column is the project's client, because that is what the grant is
 * on.
 */
const PROJECT_ALIASES = {
  p: '"p"."client_id"',
  projects: '"projects"."client_id"',
} as const;

/** The tables the raw project clause may be written against. */
export type ProjectAlias = keyof typeof PROJECT_ALIASES;
