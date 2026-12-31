import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { Client, Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnvFile } from '../../config/env';
import { withUtcTimeZone } from '../../db/prisma';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { withUser } from '../../db/database';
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
 * Three readers are used, all of them real users, and all of them made
 * by this suite:
 *
 *   - A curator, who discovers every secret article.
 *   - The author of a secret article, who discovers their own.
 *   - A developer who wrote none, who discovers none.
 *
 * The readers are written rather than borrowed, because the rule is
 * about roles and about who wrote what: a reader picked out of whatever
 * the database happens to hold is a reader whose role the test does not
 * control, and a suite that passes on a development database and fails
 * on a seeded one is a suite that is testing the database.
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

/**
 * An id for a fixture article.
 *
 * The id is written rather than defaulted, and it is written to sort
 * after every other article. The default is a random one, and another
 * suite picks "the article with the smallest id" as the article it
 * counts impressions against: a fixture whose id happened to be the
 * smallest would be picked by that suite and then taken away from it
 * in the middle of its own test.
 *
 * `ff` is the largest a uuid can begin with, so an id that begins with
 * it is never the smallest one.
 */
function fixtureId(): string {
  return `ff${randomBytes(15).toString('hex')}`;
}

describe.skipIf(!hasDatabase)('the secret articles against a database', () => {
  let db: PrismaClient;
  let pool: Pool;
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

  /**
   * The rows this suite wrote.
   *
   * They are removed again in `afterAll`, so a run leaves the database
   * as it found it and the next run starts from the same place.
   */
  const createdUserIds: string[] = [];
  const createdArticleSlugs: string[] = [];
  let createdClientId: string | null = null;

  beforeAll(async () => {
    /**
     * The application client.
     *
     * It is the application role, not the migration one, so that Row
     * Level Security applies to every query it makes. The policies are
     * the thing under test, so the connection that runs them has to be
     * the one that is subject to them.
     */
    pool = new Pool({ connectionString: withUtcTimeZone(appUrl!) });
    db = new PrismaClient({ adapter: new PrismaPg(pool) });

    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    /**
     * The turn of the article suites.
     *
     * This suite writes articles and counts articles, and so does the
     * share link suite, and the two run at the same time. A suite that
     * writes while the other one counts would count a number the other
     * one is about to change. The lock is held for the length of the
     * suite, so the two suites take turns: one writes and counts, and
     * the other waits.
     */
    await admin.query("select pg_advisory_lock(hashtext('iqz-article-fixtures'))");

    /**
     * A suffix that is unique to this run.
     *
     * The `keycloak_sub` and the `email` of a user are both unique, so
     * two suites running at the same moment would collide on them
     * without one.
     */
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    /**
     * The client the fixtures live in.
     *
     * A client of this suite's own, rather than one of the seed's, so
     * that the counts of the client are the counts of this suite's
     * articles and nothing else: another suite writing an article of
     * the same client would change what this suite expects.
     */
    const client = await admin.query(
      `insert into clients (slug, name, description)
       values ($1, $2, 'The client of the secret visibility suite')
       returning id`,
      [`fixture-visibility-${suffix}`, 'Fixture Visibility Client'],
    );

    clientId = client.rows[0].id;
    createdClientId = clientId;

    /**
     * A user of a given role.
     *
     * The rows are written as the superuser, which is the only way to
     * write a user of a given role: the application role may not write
     * one at all. The role is the point of the fixture, because the row
     * level security policies read the role from the user's row, and a
     * test that claimed a role the row does not have would be testing a
     * reader that does not exist.
     */
    const createUser = async (name: string, role: string, displayName: string) => {
      const inserted = await admin.query(
        `insert into users (keycloak_sub, email, display_name, role)
         values ($1, $2, $3, $4)
         returning id, email, keycloak_sub`,
        [`fixture-${name}-${suffix}`, `fixture-${name}-${suffix}@iqz.test`, displayName, role],
      );

      createdUserIds.push(inserted.rows[0].id);

      return inserted.rows[0] as { id: string; email: string; keycloak_sub: string };
    };

    /**
     * A curator, a developer who wrote a secret article, and a developer
     * who wrote none.
     */
    const curatorRow = await createUser('curator', 'editor', 'Fixture Curator');
    const authorRow = await createUser('author', 'developer', 'Fixture Author');
    const outsiderRow = await createUser('outsider', 'developer', 'Fixture Outsider');

    /**
     * The grants on the client.
     *
     * The author and the outsider are both granted the client, so that
     * the client's ordinary articles are discoverable to both of them.
     * The expectation of the search is the number of the client's
     * ordinary articles, and a reader who may not read the client finds
     * none of them: the grant is what makes the secret articles the
     * only difference between the two readers rather than the client's
     * articles as well.
     */
    for (const userId of [authorRow.id, outsiderRow.id]) {
      await admin.query(
        `insert into user_client_access (user_id, client_id, source)
         values ($1, $2, 'manual')`,
        [userId, clientId],
      );
    }

    /**
     * The secret article the author wrote.
     *
     * It is the article that makes the author an author: without one,
     * the author and the outsider would be the same reader. Its slug is
     * unique to this run, because the slug of an article that is not
     * deleted is unique as well.
     */
    const slug = `fixture-secret-article-${suffix}`;

    createdArticleSlugs.push(slug);

    await admin.query(
      `insert into articles (id, slug, title, symptom, error_signature, root_cause,
         solution_md, code_text, classification, status, client_id, created_by,
         published_by, published_at)
       values ($1::uuid, $2, $3, '', '', '', '', '', 'secret', 'published', $4, $5, $5, now())`,
      [fixtureId(), slug, 'A Secret Article Of This Suite', clientId, authorRow.id],
    );

    curator = {
      id: curatorRow.id,
      keycloakSub: curatorRow.keycloak_sub,
      email: curatorRow.email,
      displayName: 'Editor',
      role: 'editor',
      clientIds: [],
    };

    /**
     * The grants the readers carry.
     *
     * A real reader's request carries the clients they have been granted,
     * and the read rules of the application are written against that
     * list. A fixture that leaves it empty is a reader that cannot exist
     * in production, and the suite would then be testing a rule nobody
     * is subject to.
     */
    author = {
      id: authorRow.id,
      keycloakSub: authorRow.keycloak_sub,
      email: authorRow.email,
      displayName: 'Author',
      role: 'developer',
      clientIds: [clientId],
    };

    outsider = {
      id: outsiderRow.id,
      keycloakSub: outsiderRow.keycloak_sub,
      email: outsiderRow.email,
      displayName: 'Outsider',
      role: 'developer',
      clientIds: [clientId],
    };

    /**
     * The counts, taken after the fixtures are in place.
     *
     * The article this suite wrote is one of the secret articles, so it
     * is counted here as it is counted in the tree and in the search.
     * Counting before it was written would compare the tree against a
     * number that no longer describes the tree.
     *
     * The counts hold for the length of the suite because the suite
     * holds the lock on the article fixtures: no other suite writes an
     * article while this one is counting them.
     */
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
    /**
     * The rows this suite wrote, removed again.
     *
     * The client goes first: another suite picks a client out of the
     * database and filters a search by it, and a client that holds no
     * articles is a client whose search finds nothing. The articles go
     * next, because they point at the users, and the grants go with the
     * users. The cleanup is done as the superuser, which is the only
     * role that may remove them: the application role may not write a
     * user at all.
     */
    if (createdClientId) {
      await admin.query('delete from clients where id = $1::uuid', [createdClientId]);
    }

    if (createdArticleSlugs.length > 0) {
      await admin.query('delete from articles where slug = any($1::text[])', [
        createdArticleSlugs,
      ]);
    }

    if (createdUserIds.length > 0) {
      await admin.query('delete from user_client_access where user_id = any($1::uuid[])', [
        createdUserIds,
      ]);
      await admin.query('delete from users where id = any($1::uuid[])', [createdUserIds]);
    }

    /**
     * The turn of the article suites, given back.
     */
    await admin.query("select pg_advisory_unlock(hashtext('iqz-article-fixtures'))");

    await db.$disconnect();
    await pool.end();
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
   *
   * The statement is the one the search service sends, and it is a
   * `Prisma.Sql`: a fragment with its parameters beside it. It is run
   * through the same transaction helper the repositories use, so the
   * identity is set on the connection the statement runs on.
   */
  async function searchTotal(reader: AuthenticatedUser): Promise<number> {
    const query = searchQuery(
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
    );

    const rows = await withUser(db, reader.id, (tx) =>
      tx.$queryRaw<Array<{ kind: string; payload: { total?: number } }>>`${query}`,
    );

    const total = rows.find((row) => row.kind === 'total');

    return Number(total?.payload.total ?? 0);
  }
});
