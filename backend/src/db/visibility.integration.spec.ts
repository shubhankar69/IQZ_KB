import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { Client, Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnvFile } from '../config/env';
import { withUtcTimeZone } from './prisma';
import { hashShareToken, newShareToken, runWithShareToken } from '../common/share-token';
import type { AuthenticatedUser } from '../common/authenticated-user';
import { withUser } from './database';
import { ArticleRepository } from '../modules/articles/article.repository';
import { AnalyticsRepository } from '../modules/analytics/analytics.repository';
import { ClientRepository } from '../modules/clients/client.repository';
import { ProjectRepository } from '../modules/clients/project.repository';
import { searchQuery } from '../modules/search/search-query';
import type { ClassifiedQuery } from '../modules/search/search.types';

/**
 * The read rules, against a real database and without the database's help.
 *
 * The rules used to live only in the Row Level Security policies, and a
 * connection that bypasses them - a superuser, or a role with
 * `BYPASSRLS` - turned every one of those policies off at once. This
 * suite connects as the superuser on purpose: the policies do not apply
 * to this connection, so everything that is filtered here was filtered by
 * the application.
 *
 * That is the whole point of the change. The rules are in the
 * application, so they hold whichever role the application connects as.
 *
 * The fixtures are written rather than borrowed, because the rule is
 * about roles, about grants and about who wrote what, and a reader
 * picked out of whatever the database happens to hold is a reader whose
 * role the test does not control.
 *
 * The expectations are about the fixture articles by name, rather than
 * about counts over the corpus, so the suite says what it means and does
 * not depend on what else is in the database.
 *
 * The suite skips itself when there is no database to talk to, so a
 * checkout without one still has a green test run.
 */

loadEnvFile();

const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(migrationUrl);

const weights = {
  textRank: 0.45,
  fingerprintExact: 0.25,
  verificationRate: 0.15,
  recency: 0.1,
  popularity: 0.05,
};

const penalties = { outdated: 0.5 };

/** A query with no text, so the filter decides what matches. */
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
 * after every other article, so that a suite that picks "the article
 * with the smallest id" does not pick one of these.
 */
function fixtureId(): string {
  return `ff${randomBytes(15).toString('hex')}`;
}

describe.skipIf(!hasDatabase)('the read rules without row level security', () => {
  let db: PrismaClient;
  let pool: Pool;
  let admin: Client;

  let editor: AuthenticatedUser;
  let developer: AuthenticatedUser;
  let outsider: AuthenticatedUser;
  let administrator: AuthenticatedUser;

  /** The client the developer has been granted. */
  let grantedClientId: string;
  /** The client nobody has been granted. */
  let otherClientId: string;
  /** A project of the granted client. */
  let grantedProjectId: string;

  /** The articles, by the name the expectations use. */
  const articles: Record<string, string> = {};

  /** The token of the share link that opens the shared article. */
  let shareToken: string;

  const createdUserIds: string[] = [];
  const createdArticleSlugs: string[] = [];
  const createdClientIds: string[] = [];
  const createdSearchQueryIds: string[] = [];

  /** The suffix the fixture rows carry. */
  let fixtureSuffix: string;

  beforeAll(async () => {
    /**
     * The superuser connection.
     *
     * It is the migration connection on purpose. A superuser is not
     * subject to Row Level Security, so every policy in the database is
     * inert on this connection, and anything that is filtered out of a
     * result here was filtered out by the application.
     */
    pool = new Pool({ connectionString: withUtcTimeZone(migrationUrl!) });
    db = new PrismaClient({ adapter: new PrismaPg(pool) });

    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    /**
     * The turn of the fixtures.
     *
     * The article suites write and count at the same time, and a suite
     * that writes while another one counts would count a number that is
     * about to change. The lock is the one the other article suites take,
     * so the three of them take turns: one writes and counts, and the
     * others wait.
     */
    await admin.query("select pg_advisory_lock(hashtext('iqz-article-fixtures'))");

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    fixtureSuffix = suffix;

    /**
     * A client of this suite's own, and another one.
     *
     * Two clients are needed: the developer has to be granted one of them
     * and not the other, or there is nothing to be refused.
     */
    const granted = await admin.query(
      `insert into clients (slug, name, description)
       values ($1, $2, 'The client the visibility suite grants')
       returning id`,
      [`fixture-visibility-granted-${suffix}`, 'Fixture Granted Client'],
    );

    const other = await admin.query(
      `insert into clients (slug, name, description)
       values ($1, $2, 'The client the visibility suite does not grant')
       returning id`,
      [`fixture-visibility-other-${suffix}`, 'Fixture Other Client'],
    );

    grantedClientId = granted.rows[0].id;
    otherClientId = other.rows[0].id;
    createdClientIds.push(grantedClientId, otherClientId);

    /**
     * A project of the granted client.
     *
     * A project is visible when its client is, so an article under it is
     * visible to a reader who has been granted the client and not to one
     * who has not.
     */
    const project = await admin.query(
      `insert into projects (client_id, slug, name, description)
       values ($1, $2, 'Fixture Project', 'A project of the granted client')
       returning id`,
      [grantedClientId, `fixture-visibility-project-${suffix}`],
    );

    grantedProjectId = project.rows[0].id;

    /**
     * The users.
     *
     * Written as the superuser, which is the only way to write a user of
     * a given role.
     */
    const createUser = async (name: string, role: string) => {
      const inserted = await admin.query(
        `insert into users (keycloak_sub, email, display_name, role)
         values ($1, $2, $3, $4)
         returning id, email, keycloak_sub`,
        [
          `fixture-visibility-${name}-${suffix}`,
          `fixture-visibility-${name}-${suffix}@iqz.test`,
          `Fixture ${name}`,
          role,
        ],
      );

      createdUserIds.push(inserted.rows[0].id);

      return inserted.rows[0] as { id: string; email: string; keycloak_sub: string };
    };

    const editorRow = await createUser('editor', 'editor');
    const developerRow = await createUser('developer', 'developer');
    const outsiderRow = await createUser('outsider', 'developer');
    const administratorRow = await createUser('administrator', 'admin');

    /**
     * The grant.
     *
     * Only the developer has one. The outsider has none, and the editor
     * does not need one: an editor holds the whole knowledge base.
     */
    await admin.query(
      `insert into user_client_access (user_id, client_id, source)
       values ($1, $2, 'manual')`,
      [developerRow.id, grantedClientId],
    );

    /**
     * The articles.
     *
     * One for each way of being visible or not:
     *
     *   - `granted`: an article of a granted client.
     *   - `project`: an article of a project of a granted client.
     *   - `general`: an article that belongs to no client at all.
     *   - `ownDraft`: the developer's own draft.
     *   - `other`: an article of a client nobody has been granted.
     *   - `otherDraft`: somebody else's draft.
     *   - `shared`: an article of a client nobody has been granted, which
     *     a share link opens.
     */
    const insert = async (
      name: string,
      values: { clientId?: string | null; projectId?: string | null; status: string; author: string },
    ) => {
      const slug = `fixture-visibility-${name}-${suffix}`;
      createdArticleSlugs.push(slug);

      const inserted = await admin.query(
        `insert into articles (id, slug, title, symptom, error_signature, root_cause,
           solution_md, code_text, classification, status, client_id, project_id,
           created_by, published_by, published_at)
         values ($1::uuid, $2, $3, '', '', '', '', '', 'client_internal', $4, $5::uuid, $6::uuid,
           $7, $7, now())
         returning id`,
        [
          fixtureId(),
          slug,
          `Fixture ${name}`,
          values.status,
          values.clientId ?? null,
          values.projectId ?? null,
          values.author,
        ],
      );

      articles[name] = inserted.rows[0].id;

      return inserted.rows[0].id as string;
    };

    await insert('granted', { clientId: grantedClientId, status: 'published', author: editorRow.id });
    await insert('project', {
      clientId: grantedClientId,
      projectId: grantedProjectId,
      status: 'published',
      author: editorRow.id,
    });
    await insert('general', { status: 'published', author: editorRow.id });
    await insert('ownDraft', {
      clientId: grantedClientId,
      status: 'draft',
      author: developerRow.id,
    });
    await insert('other', { clientId: otherClientId, status: 'published', author: editorRow.id });
    await insert('otherDraft', {
      clientId: otherClientId,
      status: 'draft',
      author: editorRow.id,
    });

    const sharedId = await insert('shared', {
      clientId: otherClientId,
      status: 'published',
      author: editorRow.id,
    });

    /**
     * The share link that opens the shared article.
     *
     * The token is made here and the hash is what is stored, so the
     * database holds no working link: the token is in the test and
     * nowhere else.
     */
    shareToken = newShareToken();

    await admin.query(
      `insert into article_share_links (article_id, token_hash, created_by)
       values ($1::uuid, $2, $3)`,
      [sharedId, hashShareToken(shareToken), editorRow.id],
    );

    const reader = (
      row: { id: string; email: string; keycloak_sub: string },
      role: AuthenticatedUser['role'],
      clientIds: string[],
    ): AuthenticatedUser => ({
      id: row.id,
      keycloakSub: row.keycloak_sub,
      email: row.email,
      displayName: 'Fixture',
      role,
      clientIds,
    });

    editor = reader(editorRow, 'editor', []);
    developer = reader(developerRow, 'developer', [grantedClientId]);
    outsider = reader(outsiderRow, 'developer', []);
    administrator = reader(administratorRow, 'admin', []);

    /**
     * The failing searches.
     *
     * Two searches that found nothing, one by the developer and one by
     * the outsider, so the unmet-demand list has a row of each to show
     * or to refuse. A raw query is whatever the developer pasted, so the
     * two are told apart by their text as well as by their owner.
     */
    const insertSearch = async (owner: string, name: string) => {
      const inserted = await admin.query(
        `insert into search_queries (created_by, raw_query, normalized_query, result_count)
         values ($1::uuid, $2, $3, 0)
         returning id`,
        [owner, `fixture raw query ${name} ${suffix}`, `fixture-unmet-${name}-${suffix}`],
      );

      createdSearchQueryIds.push(inserted.rows[0].id);
    };

    await insertSearch(developerRow.id, 'developer');
    await insertSearch(outsiderRow.id, 'outsider');
  });

  afterAll(async () => {
    if (createdSearchQueryIds.length > 0) {
      await admin.query('delete from search_queries where id = any($1::uuid[])', [
        createdSearchQueryIds,
      ]);
    }

    if (createdArticleSlugs.length > 0) {
      await admin.query('delete from articles where slug = any($1::text[])', [
        createdArticleSlugs,
      ]);
    }

    if (createdClientIds.length > 0) {
      await admin.query('delete from clients where id = any($1::uuid[])', [createdClientIds]);
    }

    if (createdUserIds.length > 0) {
      await admin.query('delete from user_client_access where user_id = any($1::uuid[])', [
        createdUserIds,
      ]);
      await admin.query('delete from users where id = any($1::uuid[])', [createdUserIds]);
    }

    await admin.query("select pg_advisory_unlock(hashtext('iqz-article-fixtures'))");

    await db.$disconnect();
    await pool.end();
    await admin.end();
  });

  describe('the articles a reader may open', () => {
    it('gives the developer the articles of the client they were granted', async () => {
      const articlesRepo = new ArticleRepository(db);

      expect(await articlesRepo.findById(developer, articles.granted)).toBeDefined();
    });

    it('gives the developer the articles of the projects of that client', async () => {
      const articlesRepo = new ArticleRepository(db);

      expect(await articlesRepo.findById(developer, articles.project)).toBeDefined();
    });

    it('gives the developer the articles that belong to no client at all', async () => {
      const articlesRepo = new ArticleRepository(db);

      expect(await articlesRepo.findById(developer, articles.general)).toBeDefined();
    });

    it("gives the developer their own draft", async () => {
      const articlesRepo = new ArticleRepository(db);

      expect(await articlesRepo.findById(developer, articles.ownDraft)).toBeDefined();
    });

    it('refuses the developer the articles of a client they were not granted', async () => {
      const articlesRepo = new ArticleRepository(db);

      expect(await articlesRepo.findById(developer, articles.other)).toBeUndefined();
    });

    it("refuses the developer somebody else's draft", async () => {
      const articlesRepo = new ArticleRepository(db);

      expect(await articlesRepo.findById(developer, articles.otherDraft)).toBeUndefined();
    });

    it('refuses the outsider every article of a client', async () => {
      const articlesRepo = new ArticleRepository(db);

      expect(await articlesRepo.findById(outsider, articles.granted)).toBeUndefined();
      expect(await articlesRepo.findById(outsider, articles.project)).toBeUndefined();
      expect(await articlesRepo.findById(outsider, articles.other)).toBeUndefined();
    });

    it('gives the editor everything, drafts and all', async () => {
      const articlesRepo = new ArticleRepository(db);

      expect(await articlesRepo.findById(editor, articles.granted)).toBeDefined();
      expect(await articlesRepo.findById(editor, articles.other)).toBeDefined();
      expect(await articlesRepo.findById(editor, articles.otherDraft)).toBeDefined();
      expect(await articlesRepo.findById(editor, articles.ownDraft)).toBeDefined();
    });

    it('opens the article a share link names', async () => {
      const articlesRepo = new ArticleRepository(db);

      const row = await runWithShareToken(shareToken, () =>
        articlesRepo.findById(outsider, articles.shared),
      );

      expect(row).toBeDefined();
    });

    it('refuses the share link when the request does not carry it', async () => {
      const articlesRepo = new ArticleRepository(db);

      expect(await articlesRepo.findById(outsider, articles.shared)).toBeUndefined();
    });
  });

  describe('the articles a reader may list', () => {
    it('lists the developer the articles they may open and no others', async () => {
      const articlesRepo = new ArticleRepository(db);

      const rows = await articlesRepo.list(developer, { status: 'published', limit: 200 });

      const ids = rows.map((row) => row.id);

      expect(ids).toContain(articles.granted);
      expect(ids).toContain(articles.project);
      expect(ids).toContain(articles.general);
      expect(ids).not.toContain(articles.other);
      expect(ids).not.toContain(articles.otherDraft);
    });

    it('lists the editor every article', async () => {
      const articlesRepo = new ArticleRepository(db);

      const rows = await articlesRepo.list(editor, { status: 'published', limit: 200 });

      const ids = rows.map((row) => row.id);

      expect(ids).toContain(articles.granted);
      expect(ids).toContain(articles.other);
      expect(ids).toContain(articles.general);
    });
  });

  describe('the clients a reader may see', () => {
    it('gives the developer the clients they were granted', async () => {
      const clients = new ClientRepository(db);

      const rows = await clients.list(developer, { includeRetired: false });

      expect(rows.map((row) => row.id)).toEqual([grantedClientId]);
    });

    it('gives the editor every client', async () => {
      const clients = new ClientRepository(db);

      const rows = await clients.list(editor, { includeRetired: false });

      const ids = rows.map((row) => row.id);

      expect(ids).toContain(grantedClientId);
      expect(ids).toContain(otherClientId);
    });

    it('refuses the developer a client they were not granted', async () => {
      const clients = new ClientRepository(db);

      expect(await clients.findById(developer, otherClientId)).toBeUndefined();
    });

    it('does not tell the developer that an ungranted client exists', async () => {
      const clients = new ClientRepository(db);

      // The check that an article may be filed under a client is the same
      // one, so it is the same answer: a client the reader may not see is
      // not found, and the answer says nothing about whether it is there.
      expect(await clients.exists(developer, otherClientId)).toBe(false);
      expect(await clients.exists(developer, grantedClientId)).toBe(true);
    });
  });

  describe('the projects a reader may see', () => {
    it('gives the developer the projects of the clients they were granted', async () => {
      const projects = new ProjectRepository(db);

      const rows = await projects.listAll(developer);

      expect(rows.map((row) => row.id)).toEqual([grantedProjectId]);
    });

    it('gives the editor every project', async () => {
      const projects = new ProjectRepository(db);

      const rows = await projects.listAll(editor);

      expect(rows.map((row) => row.id)).toContain(grantedProjectId);
    });
  });

  describe('the articles a search finds', () => {
    it('keeps the articles of a client the reader was not granted out of the results', async () => {
      const total = await searchTotal(developer, otherClientId);

      // The client holds a published article, and the reader is refused
      // it, so the search finds nothing in it.
      expect(total).toBe(0);
    });

    it('finds the articles of a client the reader was granted', async () => {
      const total = await searchTotal(developer, grantedClientId);

      expect(total).toBeGreaterThan(0);
    });

    it('finds everything for an editor', async () => {
      const total = await searchTotal(editor, otherClientId);

      expect(total).toBeGreaterThan(0);
    });
  });

  describe('the failing searches a reader may see', () => {
    it('keeps the failing searches of other developers out of the list', async () => {
      const analytics = new AnalyticsRepository(db);

      const rows = await analytics.unmetDemand(developer, 200);

      const ids = rows.map((row) => row.normalized_query);

      expect(ids).toContain(`fixture-unmet-developer-${fixtureSuffix}`);
      expect(ids).not.toContain(`fixture-unmet-outsider-${fixtureSuffix}`);
    });

    it('gives the administrator every failing search', async () => {
      const analytics = new AnalyticsRepository(db);

      const rows = await analytics.unmetDemand(administrator, 200);

      const ids = rows.map((row) => row.normalized_query);

      expect(ids).toContain(`fixture-unmet-developer-${fixtureSuffix}`);
      expect(ids).toContain(`fixture-unmet-outsider-${fixtureSuffix}`);
    });
  });

  /**
   * The total the search reports for this reader and this client.
   *
   * The statement is the one the search service sends, and it is run
   * through the same transaction helper the repositories use, so the
   * identity is set on the connection the statement runs on.
   */
  async function searchTotal(reader: AuthenticatedUser, clientId: string): Promise<number> {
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
