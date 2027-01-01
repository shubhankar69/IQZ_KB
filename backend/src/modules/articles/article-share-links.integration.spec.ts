import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { Client, Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnvFile } from '../../config/env';
import { withUtcTimeZone } from '../../db/prisma';
import { hashShareToken, newShareToken, runWithShareToken } from '../../common/share-token';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticleShareLinkRepository } from './article-share-link.repository';
import { ArticleRepository } from './article.repository';

/**
 * The share links against a real database.
 *
 * A link's whole job is to admit one article to a reader the rules would
 * otherwise refuse, so what is under test is the rule: that the reader
 * cannot open the article without the token, can open it with the token,
 * can open nothing else with it, and cannot open it once the link is
 * revoked.
 *
 * The rule is in the application now. It used to be in the Row Level
 * Security policy as well, and the read this suite makes is the read the
 * application makes: the repository, with the reader's rules and the
 * token's hash on the connection. A read that left the rules out would
 * answer differently on a connection that bypasses the policies, and
 * that is the whole reason the rules are in the application.
 *
 * The article and the reader are made by this suite rather than looked
 * for, because a link only means anything against an article a reader
 * may not otherwise read: a borrowed article is an article whose client
 * the borrowed reader may already have been granted, which is a
 * different test from the one this suite makes.
 *
 * The suite skips itself when there is no database to talk to.
 */

loadEnvFile();

const appUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(appUrl && migrationUrl);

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

function asUser(id: string): AuthenticatedUser {
  return {
    id,
    keycloakSub: 'test',
    email: 'test@iqz.test',
    displayName: 'Test',
    role: 'developer',
    clientIds: [],
  };
}

describe.skipIf(!hasDatabase)('the share links against a database', () => {
  let db: PrismaClient;
  let pool: Pool;
  let admin: Client;
  let links: ArticleShareLinkRepository;
  let articles: ArticleRepository;

  /** A published secret article that belongs to a client. */
  let article: { id: string; slug: string; client_id: string; created_by: string };
  /** A developer with no grant on that client, who did not write it. */
  let outsider: string;
  /** Another published secret article of the same client. */
  let sibling: { id: string; slug: string } | null;
  /** A secret draft of the same client. */
  let draft: { id: string; slug: string } | null;

  const created: string[] = [];

  /**
   * The rows this suite wrote.
   *
   * They are removed again in `afterAll`, so a run leaves the database
   * as it found it.
   */
  const createdUserIds: string[] = [];
  const createdArticleSlugs: string[] = [];
  let createdClientId: string | null = null;

  beforeAll(async () => {
    /**
     * The application client, over the application role.
     *
     * The role is the one the application connects as, so the suite
     * checks the rules on the connection they run on in production.
     */
    pool = new Pool({ connectionString: withUtcTimeZone(appUrl!) });
    db = new PrismaClient({ adapter: new PrismaPg(pool) });
    links = new ArticleShareLinkRepository(db);
    articles = new ArticleRepository(db);

    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    /**
     * The turn of the article suites.
     *
     * This suite writes articles and the secret visibility suite counts
     * articles, and the two run at the same time. A suite that writes
     * while the other one counts would count a number the other one is
     * about to change. The lock is held for the length of the suite, so
     * the two suites take turns.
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
     * The client the articles belong to.
     *
     * A client of this suite's own, rather than one of the seed's, so
     * that the reader of the suite is a reader with no grant on it and
     * the articles of the suite are articles of no other suite.
     */
    const client = await admin.query(
      `insert into clients (slug, name, description)
       values ($1, $2, 'The client of the share link suite')
       returning id`,
      [`fixture-share-${suffix}`, 'Fixture Share Client'],
    );

    const clientId = client.rows[0].id as string;
    createdClientId = clientId;

    /**
     * A user of a given role.
     *
     * The rows are written as the superuser, which is the only way to
     * write a user of a given role.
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
     * The author of the articles, and the reader who may not read them.
     *
     * The reader is a developer with no grant on the client and no link
     * to the article, so the only thing that may open the article is the
     * token of a link. A reader who had been granted the client would
     * open it anyway, and the suite would be testing nothing.
     */
    const author = await createUser('share-author', 'developer', 'Fixture Share Author');
    const reader = await createUser('share-outsider', 'developer', 'Fixture Share Outsider');

    /**
     * A secret article of the client.
     *
     * The slug is unique to this run, because the slug of an article
     * that is not deleted is unique as well.
     */
    const createArticle = async (name: string, status: string) => {
      const slug = `fixture-share-${name}-${suffix}`;

      createdArticleSlugs.push(slug);

      const inserted = await admin.query(
        `insert into articles (id, slug, title, symptom, error_signature, root_cause,
           solution_md, code_text, classification, status, client_id, created_by,
           published_by, published_at)
         values ($1::uuid, $2, $3, '', '', '', '', '', 'secret', $4::article_status, $5, $6, $6,
           case when $4::article_status = 'published' then now() else null end)
         returning id, slug, client_id, created_by`,
        [fixtureId(), slug, 'A Secret Article Of This Suite', status, clientId, author.id],
      );

      return inserted.rows[0] as {
        id: string;
        slug: string;
        client_id: string;
        created_by: string;
      };
    };

    article = await createArticle('secret', 'published');
    sibling = await createArticle('sibling', 'published');
    draft = await createArticle('draft', 'draft');

    outsider = reader.id;
  });

  afterAll(async () => {
    // The table has no delete policy for the application role, by design:
    // a link is revoked and never removed. The test cleans up as the
    // superuser.
    if (created.length > 0) {
      await admin.query('delete from article_share_links where id = any($1::uuid[])', [created]);
    }

    /**
     * The client goes first.
     *
     * Another suite picks a client out of the database and filters a
     * search by it, and a client that holds no articles is a client
     * whose search finds nothing. Removing the client before the
     * articles it holds takes that window away.
     */
    if (createdClientId) {
      await admin.query('delete from clients where id = $1::uuid', [createdClientId]);
    }

    /**
     * The articles go next, because they point at the users.
     */
    if (createdArticleSlugs.length > 0) {
      await admin.query('delete from articles where slug = any($1::text[])', [
        createdArticleSlugs,
      ]);
    }

    if (createdUserIds.length > 0) {
      await admin.query('delete from users where id = any($1::uuid[])', [createdUserIds]);
    }

    /**
     * The turn of the article suites, given back.
     */
    await admin.query("select pg_advisory_unlock(hashtext('iqz-article-fixtures'))");

    await admin.end();
    await db.$disconnect();
    await pool.end();
  });

  /**
   * What the outsider can read by slug, with or without a token.
   *
   * The read is the one the application makes: the repository, with the
   * reader's rules and the token's hash on the connection. The token
   * travels in the request and never in the query, so it is the hash
   * that is looked up, and the read is the same one whether the token
   * came or not.
   */
  async function readBySlug(slug: string, token?: string) {
    return runWithShareToken(token, async () => {
      const row = await articles.findBySlug(asUser(outsider), slug);

      return row ? [row] : [];
    });
  }

  /** A link for an article, made by its author. */
  async function linkFor(row: { id: string; created_by: string }) {
    const token = newShareToken();
    const link = await links.create(asUser(row.created_by), {
      articleId: row.id,
      tokenHash: hashShareToken(token),
    });
    created.push(link.id);
    return { token, id: link.id };
  }

  it('has a reader and an article to test with', () => {
    // The rest of the suite is about a reader who cannot see the
    // article. Without one there is nothing to test, and a green run
    // would be a lie.
    expect(article).toBeTruthy();
    expect(outsider).toBeTruthy();
  });

  it('keeps the article from a reader who has no grant and no link', async () => {
    expect(await readBySlug(article.slug)).toHaveLength(0);
  });

  it('opens the article to a reader who holds a live link', async () => {
    const { token } = await linkFor(article);

    const rows = await readBySlug(article.slug, token);

    expect(rows.map((row) => row.id)).toEqual([article.id]);
  });

  it('opens nothing else to the holder of a link', async () => {
    const { token } = await linkFor(article);

    if (sibling) {
      expect(await readBySlug(sibling.slug, token)).toHaveLength(0);
    }

    // The reader's own view of the knowledge base is unchanged: the
    // token adds one article to whatever they could already read.
    const withoutToken = await readBySlug(article.slug);
    expect(withoutToken).toHaveLength(0);
  });

  it('refuses a token that was never a link', async () => {
    expect(await readBySlug(article.slug, newShareToken())).toHaveLength(0);
  });

  it('stops opening the article once the link is revoked', async () => {
    const { token, id } = await linkFor(article);

    expect(await readBySlug(article.slug, token)).toHaveLength(1);

    const revoked = await links.revoke(asUser(article.created_by), article.id, id);
    expect(revoked).toBe(true);

    expect(await readBySlug(article.slug, token)).toHaveLength(0);
  });

  it('says there was nothing to revoke the second time', async () => {
    const { id } = await linkFor(article);

    expect(await links.revoke(asUser(article.created_by), article.id, id)).toBe(true);
    expect(await links.revoke(asUser(article.created_by), article.id, id)).toBe(false);
  });

  it('keeps a draft out of reach of a link, whatever the row says', async () => {
    expect(draft).toBeTruthy();

    // The rule asks for a published or outdated article as well as the
    // link, so a row pointing at a draft opens nothing. The row is made
    // as the superuser, which is the only way to get one past the
    // service, to prove the rule rather than the service.
    const token = newShareToken();
    const inserted = await admin.query(
      `insert into article_share_links (article_id, token_hash, created_by)
       values ($1, $2, $3) returning id`,
      [draft!.id, hashShareToken(token), article.created_by],
    );
    created.push(inserted.rows[0].id);

    expect(await readBySlug(draft!.slug, token)).toHaveLength(0);
  });

  it('names the link a token belongs to', async () => {
    const { token, id } = await linkFor(article);

    const named = await runWithShareToken(token, () =>
      links.idForCurrentToken(asUser(outsider)),
    );

    expect(named).toBe(id);
  });

  it('names no link for a request without a token', async () => {
    expect(await links.idForCurrentToken(asUser(outsider))).toBeNull();
  });

  it('shows the links of an article to its author and to nobody else', async () => {
    const { id } = await linkFor(article);

    const mine = await links.listForArticle(asUser(article.created_by), article.id);
    expect(mine.map((link) => link.id)).toContain(id);

    // The outsider holds a token for this article and still cannot read
    // the table: the token opens the article, not the links.
    const theirs = await links.listForArticle(asUser(outsider), article.id);
    expect(theirs.map((link) => link.id)).not.toContain(id);
  });
});
