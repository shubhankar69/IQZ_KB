import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, Pool } from 'pg';
import { Kysely, PostgresDialect } from 'kysely';
import { loadEnvFile } from '../../config/env';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import { hashShareToken, newShareToken, runWithShareToken } from '../../common/share-token';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticleShareLinkRepository } from './article-share-link.repository';

/**
 * The share links against a real database.
 *
 * A link's whole job is to admit one article to a reader the policies
 * would otherwise refuse, so what is under test is the policy: that the
 * reader cannot open the article without the token, can open it with the
 * token, can open nothing else with it, and cannot open it once the link
 * is revoked.
 *
 * The suite skips itself when there is no database to talk to.
 */

loadEnvFile();

const appUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(appUrl && migrationUrl);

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
  let db: Kysely<Database>;
  let admin: Client;
  let links: ArticleShareLinkRepository;

  /** A published secret article that belongs to a client. */
  let article: { id: string; slug: string; client_id: string; created_by: string };
  /** A developer with no grant on that client, who did not write it. */
  let outsider: string;
  /** Another published secret article of the same client. */
  let sibling: { id: string; slug: string } | null;
  /** A secret draft of the same client. */
  let draft: { id: string; slug: string } | null;

  const created: string[] = [];

  beforeAll(async () => {
    db = new Kysely<Database>({
      dialect: new PostgresDialect({ pool: new Pool({ connectionString: appUrl }) }),
    });
    links = new ArticleShareLinkRepository(db);

    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    const found = await admin.query(`
      select id, slug, client_id, created_by
      from articles
      where classification = 'secret'
        and status = 'published'
        and deleted_at is null
        and client_id is not null
      order by created_at
      limit 1
    `);
    article = found.rows[0];

    const readers = await admin.query(
      `select u.id
       from users u
       where u.role = 'developer'
         and u.deleted_at is null
         and u.id <> $2
         and not exists (
           select 1 from user_client_access g
           where g.user_id = u.id and g.client_id = $1 and g.deleted_at is null
         )
         and not exists (
           select 1 from article_share_links s
           where s.article_id = $3 and s.created_by = u.id
         )
       order by u.email
       limit 1`,
      [article.client_id, article.created_by, article.id],
    );
    outsider = readers.rows[0]?.id;

    const siblings = await admin.query(
      `select id, slug from articles
       where classification = 'secret' and status = 'published' and deleted_at is null
         and client_id = $1 and id <> $2
       limit 1`,
      [article.client_id, article.id],
    );
    sibling = siblings.rows[0] ?? null;

    const drafts = await admin.query(
      `select id, slug from articles
       where classification = 'secret' and status = 'draft' and deleted_at is null
         and client_id = $1
       limit 1`,
      [article.client_id],
    );
    draft = drafts.rows[0] ?? null;
  });

  afterAll(async () => {
    // The table has no delete policy for the application role, by design:
    // a link is revoked and never removed. The test cleans up as the
    // superuser.
    if (created.length > 0) {
      await admin.query('delete from article_share_links where id = any($1::uuid[])', [created]);
    }
    await admin.end();
    await db.destroy();
  });

  /** What the outsider can read by slug, with or without a token. */
  async function readBySlug(slug: string, token?: string) {
    return runWithShareToken(token, () =>
      withUser(db, outsider, (trx) =>
        trx
          .selectFrom('articles')
          .where('slug', '=', slug)
          .where('deleted_at', 'is', null)
          .select(['id', 'slug'])
          .execute(),
      ),
    );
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

    // The policy asks for a published or outdated article as well as the
    // link, so a row pointing at a draft opens nothing. The row is made
    // as the superuser, which is the only way to get one past the
    // service, to prove the policy rather than the service.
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
