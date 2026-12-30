import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, Pool } from 'pg';
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresDialect,
  PostgresIntrospector,
  PostgresQueryCompiler,
  sql,
} from 'kysely';
import { loadEnvFile } from '../../config/env';
import type { Database } from '../../db/types';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticleRepository } from './article.repository';
import { BrowseRepository } from '../browse/browse.repository';
import { searchQuery } from '../search/search-query';
import type { ClassifiedQuery } from '../search/search.types';

/**
 * The discovery rule, against a real database.
 *
 * The unit tests read the SQL. This one runs it, because the rule is
 * about which rows come back and a rule about rows is only true if the
 * database agrees.
 *
 * Three readers are used, all of them real users in the development
 * database:
 *
 *   - A curator, who discovers every secret article.
 *   - The author of a secret article, who discovers their own.
 *   - A developer who wrote none, who discovers none.
 *
 * The expectations are counted from the database rather than written
 * out, so the test says what it means rather than what the answer was
 * on the day it was written.
 *
 * The suite skips itself when there is no database to talk to, so a
 * checkout without one still has a green test run.
 */

loadEnvFile();

const appUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(appUrl && migrationUrl);

/**
 * A Kysely instance that compiles a query without a database.
 *
 * The search statement is built out of fragments and run through `pg`
 * directly, so the statement has to be compiled somewhere that is not
 * the database itself.
 */
const compiler = new Kysely<Database>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (instance) => new PostgresIntrospector(instance),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
});

const weights = {
  textRank: 0.45,
  fingerprintExact: 0.25,
  verificationRate: 0.15,
  recency: 0.1,
  popularity: 0.05,
};

const penalties = { outdated: 0.5 };

/** A query with no text, so every article in the base matches it. */
const classified: ClassifiedQuery = {
  kind: 'text',
  raw: '',
  terms: '',
  fragment: '',
  fingerprint: null,
  normalized: '',
  exceptionClass: null,
};

describe.skipIf(!hasDatabase)('the secret articles against a database', () => {
  let db: Kysely<Database>;
  let admin: Client;

  let curator: AuthenticatedUser;
  let author: AuthenticatedUser;
  let outsider: AuthenticatedUser;

  /**
   * The counts the expectations are built from.
   *
   * Every one of them is counted over the published and outdated
   * articles, which is what the search and the browse tree hold.
   */
  let ordinary: number;
  let secrets: number;
  let authorSecrets: number;

  /**
   * The client the search is filtered to.
   *
   * A search with no text and no filter matches nothing on purpose: it
   * would be a browse of every article in the knowledge base. A filter
   * and no text lists the filter's articles instead, which is what the
   * filter panel does before anything has been typed. So the search is
   * run against one client, and the client's secret articles are what
   * the three readers disagree about.
   */
  let clientId: string;
  let clientOrdinary: number;
  let clientSecrets: number;
  let clientAuthorSecrets: number;

  beforeAll(async () => {
    db = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: new Pool({ connectionString: appUrl }) }),
    });

    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    /**
     * A curator, a developer who wrote a secret article, and a developer
     * who wrote none.
     *
     * The roles come from the database rather than being asserted here,
     * because the row level security policies read the role from the
     * user's row, and a test that claimed a role the row does not have
     * would be testing a reader that does not exist.
     */
    const editor = await admin.query(
      "select id, email from users where role = 'editor' and deleted_at is null order by email limit 1",
    );

    const authorRow = await admin.query(`
      select u.id, u.email, a.client_id
      from users u
      join articles a on a.created_by = u.id
      where u.role = 'developer'
        and u.deleted_at is null
        and a.classification = 'secret'
        and a.status in ('published', 'outdated')
        and a.deleted_at is null
        and a.client_id is not null
      order by u.email
      limit 1
    `);

    const outsiderRow = await admin.query(`
      select u.id, u.email
      from users u
      where u.role = 'developer'
        and u.deleted_at is null
        and not exists (
          select 1 from articles a
          where a.created_by = u.id
            and a.classification = 'secret'
            and a.status in ('published', 'outdated')
            and a.deleted_at is null
        )
      order by u.email
      limit 1
    `);

    curator = {
      id: editor.rows[0].id,
      keycloakSub: 'test',
      email: editor.rows[0].email,
      displayName: 'Editor',
      role: 'editor',
      clientIds: [],
    };

    author = {
      id: authorRow.rows[0].id,
      keycloakSub: 'test',
      email: authorRow.rows[0].email,
      displayName: 'Author',
      role: 'developer',
      clientIds: [],
    };

    outsider = {
      id: outsiderRow.rows[0].id,
      keycloakSub: 'test',
      email: outsiderRow.rows[0].email,
      displayName: 'Outsider',
      role: 'developer',
      clientIds: [],
    };

    const counted = await admin.query(`
      select
        count(*) filter (where classification <> 'secret')::int as ordinary,
        count(*) filter (where classification = 'secret')::int as secrets
      from articles
      where status in ('published', 'outdated') and deleted_at is null
    `);

    ordinary = counted.rows[0].ordinary;
    secrets = counted.rows[0].secrets;

    const mine = await admin.query(
      `select count(*)::int as n
       from articles
       where classification = 'secret'
         and status in ('published', 'outdated')
         and deleted_at is null
         and created_by = $1`,
      [author.id],
    );

    authorSecrets = mine.rows[0].n;

    clientId = authorRow.rows[0].client_id;

    const clientCounted = await admin.query(
      `select
         count(*) filter (where classification <> 'secret')::int as ordinary,
         count(*) filter (where classification = 'secret')::int as secrets,
         count(*) filter (where classification = 'secret' and created_by = $2)::int as mine
       from articles
       where status in ('published', 'outdated')
         and deleted_at is null
         and client_id = $1`,
      [clientId, author.id],
    );

    clientOrdinary = clientCounted.rows[0].ordinary;
    clientSecrets = clientCounted.rows[0].secrets;
    clientAuthorSecrets = clientCounted.rows[0].mine;
  });

  afterAll(async () => {
    await db.destroy();
    await admin.end();
  });

  it('counts the secret articles out of the browse tree for an outsider', async () => {
    const browse = new BrowseRepository(db);

    const tree = await browse.tree(outsider);
    const total = tree.counts.reduce((sum, group) => sum + Number(group.n), 0);

    // The tree holds what the reader may discover, and an outsider
    // discovers no secret article at all. What an outsider may discover
    // at all is scoped to the clients they are granted (migration 031),
    // so the expectation is counted from the grants rather than from the
    // whole corpus.
    expect(total).toBe(await discoverableOrdinary(outsider.id));
  });

  it('counts the secret articles into the browse tree for a curator', async () => {
    const browse = new BrowseRepository(db);

    const tree = await browse.tree(curator);
    const total = tree.counts.reduce((sum, group) => sum + Number(group.n), 0);

    expect(total).toBe(ordinary + secrets);
  });

  it("counts the author's own secret articles into their browse tree", async () => {
    const browse = new BrowseRepository(db);

    const tree = await browse.tree(author);
    const total = tree.counts.reduce((sum, group) => sum + Number(group.n), 0);

    expect(total).toBe((await discoverableOrdinary(author.id)) + authorSecrets);
  });

  it('lists no secret article to an outsider', async () => {
    const rows = await listAll(outsider);

    expect(rows.filter((row) => row.classification === 'secret')).toHaveLength(0);
  });

  it("lists the author's own secret articles and no others", async () => {
    const rows = await listAll(author);
    const mine = rows.filter((row) => row.classification === 'secret');

    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((row) => row.created_by === author.id)).toBe(true);
  });

  it('lists every secret article to a curator', async () => {
    const rows = await listAll(curator);
    const listed = rows.filter((row) => row.classification === 'secret');

    const expected = await admin.query(
      `select count(*)::int as n
       from articles
       where classification = 'secret' and status = 'published' and deleted_at is null`,
    );

    expect(listed.length).toBe(expected.rows[0].n);
  });

  it('keeps the secret articles out of the search of an outsider', async () => {
    const total = await searchTotal(outsider);

    expect(total).toBe(clientOrdinary);
  });

  it('finds every secret article in the search of a curator', async () => {
    const total = await searchTotal(curator);

    expect(total).toBe(clientOrdinary + clientSecrets);
  });

  it("finds the author's own secret articles in their search", async () => {
    const total = await searchTotal(author);

    expect(total).toBe(clientOrdinary + clientAuthorSecrets);
  });

  /**
   * The ordinary articles a reader may discover, counted as the superuser.
   *
   * Since migration 031 a developer reads the articles of the clients
   * they are granted, the articles that belong to no client at all, and
   * their own. The browse tree is scoped by the same policies, so its
   * total is this number, plus the reader's own secret articles, which
   * the discovery rule adds.
   */
  async function discoverableOrdinary(readerId: string): Promise<number> {
    const result = await admin.query(
      `select count(*)::int as n
       from articles a
       where a.status in ('published', 'outdated')
         and a.deleted_at is null
         and a.classification <> 'secret'
         and (
           a.created_by = $1
           or (a.client_id is null and a.project_id is null)
           or a.client_id in (
             select client_id from user_client_access
             where user_id = $1 and deleted_at is null
           )
           or a.project_id in (
             select p.id
             from projects p
             join user_client_access g on g.client_id = p.client_id
             where g.user_id = $1 and g.deleted_at is null
           )
         )`,
      [readerId],
    );

    return result.rows[0].n;
  }

  /**
   * Every published article the reader may see, page by page.
   *
   * The list is a page at a time, so a reader who is going to be asked
   * about the whole of it has to walk the whole of it.
   */
  async function listAll(reader: AuthenticatedUser) {
    const articles = new ArticleRepository(db);
    const all: Array<{ classification: string; created_by: string }> = [];

    for (let offset = 0; ; offset += 200) {
      const page = await articles.list(reader, { limit: 200, offset });
      all.push(...page);

      // A short page is the last one.
      if (page.length < 200) break;
    }

    return all;
  }

  /**
   * The total the search reports for this reader.
   *
   * The statement is run as the reader, with the reader's identity set on
   * the session, because that is how the search runs in production: the
   * row level security policies decide what it may read, and the
   * discovery rule decides what it may find.
   */
  async function searchTotal(reader: AuthenticatedUser): Promise<number> {
    const compiled = searchQuery(
      classified,
      reader,
      { clientId },
      [],
      20,
      0,
      weights,
      penalties,
      548,
      5,
    ).compile(compiler);

    const result = await db.transaction().execute(async (trx) => {
      await sql`select set_config('app.user_id', ${reader.id}, true)`.execute(trx);
      return trx.executeQuery(compiled);
    });

    const rows = result.rows as Array<{ kind: string; payload: { total?: number } }>;
    const total = rows.find((row) => row.kind === 'total');

    return Number(total?.payload.total ?? 0);
  }
});
