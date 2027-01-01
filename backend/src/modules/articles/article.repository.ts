import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  DUPLICATE_SIMILARITY_THRESHOLD,
  RELATED_DEFAULTS,
  isUuid,
  type ArticleStatus,
} from '../../shared';
import type { ArticleInsert, ArticleSelect, ArticleUpdate } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp, updateStamp } from '../../db/audit-columns';
import { displayNames } from '../../db/display-names';
import { articleScope, articleScopeSql } from '../../db/visibility';
import { seesEverySecret, secretScopePredicate, secretScopeSql, noSecretScopeSql } from './secret-visibility';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import type { ArticleListFilters } from './article.types';
import type { RelatedCandidate, ArticleSummaryRow } from './article.types';
import { ARTICLE_SUMMARY_COLUMNS } from './article.types';

/** The page size cap, applied by the service before it gets here. */
const MAX_PAGE_SIZE = 200;
const DEFAULT_PAGE_SIZE = 50;

/**
 * Data access for the `articles` table.
 *
 * Every read carries the read rules of the application:
 * `db/visibility.ts` says which articles this reader may see, and a
 * query that leaves the rule out cannot leak another client's article.
 *
 * The database used to hold the same rule as a Row Level Security
 * policy, and the two were applied together. The policies are gone now
 * (migration 002), so the rule is in the query and nowhere else, and it
 * is in the query on purpose: the answer is the same whichever role the
 * application connects as.
 *
 * The repository knows about rows. It does not know about summaries,
 * masking, slugs or permissions: those belong to the services above it.
 */
@Injectable()
export class ArticleRepository {
  constructor(private readonly db: PrismaClient) {}

  async findById(user: AuthenticatedUser, id: string): Promise<ArticleSelect | undefined> {
    const row = await withUser(this.db, user.id, async (tx) =>
      tx.articles.findFirst({
        where: { deleted_at: null, id, AND: [await articleScope(tx, user)] },
      }),
    );

    return row ?? undefined;
  }

  async findBySlug(user: AuthenticatedUser, slug: string): Promise<ArticleSelect | undefined> {
    const row = await withUser(this.db, user.id, async (tx) =>
      tx.articles.findFirst({
        where: { deleted_at: null, slug, AND: [await articleScope(tx, user)] },
      }),
    );

    return row ?? undefined;
  }

  /**
   * Resolve an article reference (a slug or a uuid) to its row.
   *
   * Articles are addressed by slug in the URL, but the sub-resources
   * (verifications, comments, bookmarks) key on the id. Comparing a `uuid`
   * column against a slug string makes Postgres try to parse the slug as a
   * uuid, so the two are looked up separately rather than in one query.
   */
  async findByReference(
    user: AuthenticatedUser,
    idOrSlug: string,
  ): Promise<ArticleSelect | undefined> {
    const bySlug = await this.findBySlug(user, idOrSlug);
    if (bySlug) return bySlug;

    if (!isUuid(idOrSlug)) return undefined;

    return this.findById(user, idOrSlug);
  }

  async list(user: AuthenticatedUser, filters: ArticleListFilters): Promise<ArticleSelect[]> {
    const limit = Math.min(filters.limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    const offset = filters.offset ?? 0;

    return withUser(this.db, user.id, async (tx) => {
      const where: Prisma.articlesWhereInput = {
        deleted_at: null,
        status: filters.status ?? 'published',
      };

      /**
       * The list is a place articles are discovered, so the secret ones in
       * it are the ones this reader may discover: every one of them for a
       * curator, and their own for an author.
       *
       * Without this a secret article would be listed to anybody who asked
       * for the list, with its excerpt redacted but its title on the
       * screen, which is the discovery the classification exists to stop.
       * It stays reachable by its id or its slug, so a curator can hand one
       * over as a link.
       */
      if (!seesEverySecret(user)) {
        Object.assign(where, secretScopePredicate(user));
      }

      /**
       * The read rules of the reader.
       *
       * Under `AND`, because the scope carries an `OR` of its own: spread
       * into the `where`, it would overwrite the `OR` of the secret rule
       * above and quietly become a different rule.
       */
      where.AND = [await articleScope(tx, user)];

      if (filters.clientId) {
        where.client_id = filters.clientId;
      }
      if (filters.projectId) {
        where.project_id = filters.projectId;
      }

      return tx.articles.findMany({
        where,
        orderBy: { updated_at: 'desc' },
        take: limit,
        skip: offset,
      });
    });
  }

  /**
   * Published articles that may already cover the same problem.
   *
   * Three signals, strongest first: an exact error fingerprint means the
   * same error, verbatim; an exact or substring title match means the same
   * thing in the same words; and a trigram similarity above the shared
   * threshold catches the near-misses ("Connection pool exhausted" against
   * "Connection pool exhaustion under load"), which are exactly the articles
   * that fragment a knowledge base if nobody notices them.
   *
   * The trigram check is the one that costs a scan, so it runs on an
   * editor-triggered action rather than on the search path.
   */
  async findPossibleDuplicates(
    user: AuthenticatedUser,
    title: string,
    fingerprint: string | null,
    limit = 20,
  ): Promise<ArticleSummaryRow[]> {
    return withUser(this.db, user.id, async (tx) => {
      /**
       * The candidates are a list too, and a secret article that turns up
       * as a duplicate candidate is a secret article that has been found.
       * The rule is the same one the search and the browse tree apply.
       */
      const secretScope = seesEverySecret(user)
        ? Prisma.sql`true`
        : secretScopeSql(user, 'articles');

      /**
       * The trigram similarity is a function of the title rather than a
       * column, so it cannot be written as a condition on a field. It is
       * the reason this query is written as raw SQL.
       */
      const titleMatches = fingerprint
        ? Prisma.sql`(
            articles.error_fingerprint = ${fingerprint}
            OR articles.title = ${title}
            OR similarity(articles.title, ${title}) > ${DUPLICATE_SIMILARITY_THRESHOLD}
          )`
        : Prisma.sql`(
            articles.title = ${title}
            OR articles.title ILIKE ${`%${title}%`}
            OR similarity(articles.title, ${title}) > ${DUPLICATE_SIMILARITY_THRESHOLD}
          )`;

      const columns = Prisma.join(
        ARTICLE_SUMMARY_COLUMNS.map((column) => Prisma.raw(`articles.${column}`)),
      );

      return tx.$queryRaw<ArticleSummaryRow[]>`
        SELECT ${columns}
          FROM articles
         WHERE articles.deleted_at IS NULL
           AND articles.status = 'published'
           AND ${secretScope}
           AND ${articleScopeSql(user, 'articles')}
           AND ${titleMatches}
         LIMIT ${limit}
      `;
    });
  }

  /**
   * The articles related to this one.
   *
   * Three signals, and they are the search's own: an exact fingerprint
   * match, a trigram match on the error fragment, and a trigram match on
   * the title. The first is the same error verbatim. The second is the
   * same error seen from another project, which the fingerprint misses
   * because the frames name a different class. The third is the same
   * problem in different words.
   *
   * Nothing here filters by client. A bug that shows up in one project
   * very often shows up in another, and the whole point of the list is
   * that the reader is shown the article that already has the answer.
   * What the reader may see is decided by the read rules, which every
   * query in this one is subject to, and not by this method.
   *
   * The one thing this method does filter is the discovery of the secret
   * articles: a list is a place articles turn up, so the rule about who
   * may discover one applies here as it does in the search.
   *
   * The candidates are found with the indexed operators and the exact
   * similarities are computed on the candidates, rather than the other
   * way round. Comparing every article with every other one is a scan
   * of the knowledge base, and the indexes narrow it to the articles
   * that are worth comparing.
   */
  async findRelated(
    user: AuthenticatedUser,
    source: ArticleSelect,
    limit: number,
  ): Promise<RelatedCandidate[]> {
    return withUser(this.db, user.id, async (tx) => {
      /**
       * The trigram threshold the candidates are found at.
       *
       * The `%` operator uses the session's threshold, and the floors
       * that decide what is related are higher than it, so it is set
       * here rather than left to whatever the server has. Otherwise the
       * candidate set could be narrower than the floors allow, and an
       * article that should have been listed would not have been.
       */
      await tx.$executeRaw`select set_config('pg_trgm.similarity_threshold', '0.3', true)`;

      /**
       * The secret articles in the candidate set.
       *
       * A related-article list is a way into more of the knowledge base
       * than the reader was shown, so it carries no secret article at
       * all for anybody but a curator. The author exception the search
       * and the duplicate check carry is not here: an author opens their
       * own article by its address, and a title in a list of lookalikes
       * is a discovery the link-free reader did not ask for. The article
       * the list is built around is excluded by its id, not by its
       * classification, so an author looking at their own secret article
       * does not find it listed as related to itself.
       */
      const secretScope = seesEverySecret(user)
        ? Prisma.sql`true`
        : noSecretScopeSql('a');

      return tx.$queryRaw<RelatedCandidate[]>`
        WITH p AS (
          SELECT
            ${source.id}::uuid AS source_id,
            ${source.error_fingerprint}::text AS fp,
            ${source.error_fragment}::text AS frag,
            ${source.title}::text AS title
        ),
        candidate AS MATERIALIZED (
          SELECT
            a.id, a.slug, a.title, a.symptom, a.classification, a.status,
            a.client_id, a.project_id, a.version_scope, a.published_at, a.updated_at,
            (p.fp IS NOT NULL AND a.error_fingerprint = p.fp) AS fingerprint_match,
            similarity(a.error_fragment, p.frag) AS fragment_similarity,
            similarity(a.title, p.title) AS title_similarity,
            COALESCE(v.worked, 0) AS worked_count,
            COALESCE(v.total, 0) AS total_count
          FROM articles a
          CROSS JOIN p
          LEFT JOIN LATERAL (
            SELECT
              count(*) FILTER (WHERE outcome = 'worked')::int AS worked,
              count(*)::int AS total
            FROM verifications
            WHERE article_id = a.id
              AND deleted_at IS NULL
          ) v ON true
          WHERE a.deleted_at IS NULL
            AND a.status IN ('published', 'outdated')
            AND ${secretScope}
            AND ${articleScopeSql(user, 'a')}
            AND a.id <> p.source_id
            AND (
              (p.fp IS NOT NULL AND a.error_fingerprint = p.fp)
              OR a.error_fragment % p.frag
              OR a.title % p.title
            )
        )
        SELECT * FROM candidate
        WHERE fingerprint_match
          OR fragment_similarity >= ${RELATED_DEFAULTS.fragmentFloor}
          OR title_similarity >= ${RELATED_DEFAULTS.titleFloor}
        ORDER BY
          fingerprint_match DESC,
          (CASE
            WHEN fingerprint_match THEN 1
            ELSE (fragment_similarity + title_similarity) / 2
          END) DESC,
          (CASE
            WHEN total_count > 0 THEN worked_count::float / total_count
            ELSE 0.5
          END) DESC,
          updated_at DESC
        LIMIT ${limit}
      `;
    });
  }

  /**
   * Whether a slug is taken.
   *
   * Through `app_slug_is_taken`, which sees every live article, including
   * the drafts, which the read rules hide from an ordinary reader. A
   * slug that is proposed in good faith and refused by the database is a
   * 500 for the author.
   */
  async isSlugTaken(slug: string): Promise<boolean> {
    const rows = await this.db.$queryRaw<{ taken: boolean }[]>`
      select app_slug_is_taken(${slug}) as taken
    `;

    return Boolean(rows[0]?.taken);
  }

  async insert(
    user: AuthenticatedUser,
    values: ArticleInsert,
  ): Promise<ArticleSelect> {
    return withUser(this.db, user.id, (tx) =>
      tx.articles.create({
        data: { ...values, ...createStamp(user.id) },
      }),
    );
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    patch: ArticleUpdate,
  ): Promise<void> {
    await withUser(this.db, user.id, async (tx) =>
      tx.articles.updateMany({
        where: { id, AND: [await articleScope(tx, user)] },
        data: { ...patch, ...updateStamp(user.id) },
      }),
    );
  }

  /**
   * Delete an article.
   *
   * The row is kept, stamped with who deleted it and when, and the
   * policies hide it from every read, so the article is gone as far as
   * the application is concerned, and the fact that it was removed by a
   * particular person is still on the record.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    await withUser(this.db, user.id, async (tx) =>
      tx.articles.updateMany({
        where: { id, AND: [await articleScope(tx, user)] },
        data: deleteStamp(user.id),
      }),
    );
  }

  /**
   * Move an article to a new lifecycle state.
   *
   * The publish path records `published_at` and `published_by`; the others
   * leave them alone. Both are expressed here so the caller does not have
   * to know which fields each transition touches.
   *
   * Leaving them alone is not the same as clearing them. A demotion used
   * to write `published_at = null`, which took the record of when an
   * article was published with it: marking an article outdated or
   * archiving it erased the publication date, and the editor page and
   * every article list that shows it then reported the article as never
   * having been published. The demotion does not undo the publication, so
   * it does not clear the record of it.
   *
   * The two are therefore told apart by whether the publication is
   * supplied at all. Supplying it sets the columns; leaving it out does
   * not mention them, so the row keeps the values it had.
   */
  async setStatus(
    user: AuthenticatedUser,
    id: string,
    status: ArticleStatus,
    published?: { at: Date; by: string },
  ): Promise<void> {
    await withUser(this.db, user.id, async (tx) =>
      tx.articles.updateMany({
        where: { id, AND: [await articleScope(tx, user)] },
        data: {
          status,
          ...(published
            ? { published_at: published.at, published_by: published.by }
            : {}),
          ...updateStamp(user.id),
        },
      }),
    );
  }

  /**
   * An article the reader may open, with its status.
   *
   * Only the id and the status, because that is all the question needs
   * answered. The article's own row is a wide one (the generated search
   * vectors are most of it), and there is no reason to fetch any of it to
   * say whether an article is there and where it is in its life.
   */
  async findVisible(
    user: AuthenticatedUser,
    id: string,
  ): Promise<{ id: string; status: ArticleStatus } | undefined> {
    const row = await withUser(this.db, user.id, async (tx) =>
      tx.articles.findFirst({
        where: { deleted_at: null, id, AND: [await articleScope(tx, user)] },
        select: { id: true, status: true },
      }),
    );

    return row ?? undefined;
  }

  /**
   * The display names of the given authors, keyed by author id.
   *
   * Through `app_display_names` rather than a direct read of `users`: the
   * helper exposes the display name and nothing else, so a plain read
   * cannot widen by accident to the email address or the role.
   */
  async findAuthorNames(
    user: AuthenticatedUser,
    authorIds: string[],
  ): Promise<Map<string, string>> {
    return displayNames(this.db, user, authorIds);
  }
}
