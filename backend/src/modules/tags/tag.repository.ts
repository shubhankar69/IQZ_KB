import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { TAG_NEAR_DUPLICATE_THRESHOLD, type TagKind } from '../../shared';
import type { TagSelect } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp, updateStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/** A tag, as the console needs it: the row and how often it is used. */
type TagWithUsage = Pick<
  TagSelect,
  'id' | 'slug' | 'display_name' | 'kind' | 'is_canonical'
> & {
  usage: string | number | bigint | null;
};

/**
 * A near-duplicate pair: the free-form tag, the curated tag it resembles,
 * and how alike they are.
 *
 * There is no row type for this in `src/db/types.ts`, because it is not a
 * row of one table: it is two rows of `tags` read side by side, with the
 * similarity between them.
 */
type TagNearDuplicateRow = {
  id: string;
  slug: string;
  display_name: string;
  kind: TagKind;
  is_canonical: boolean;
  canonical_id: string;
  canonical_slug: string;
  canonical_display_name: string;
  canonical_kind: TagKind;
  canonical_is_canonical: boolean;
  similarity: number;
};

/**
 * The insert for a new tag.
 *
 * The conflict target names the index, and the index is partial: a slug is
 * unique among the *live* tags, so a soft-deleted tag does not stop the
 * name being used again. Postgres matches a conflict target against an
 * index by its columns *and* its predicate, so the target has to carry the
 * predicate too. Without it there is no index to infer and the insert
 * fails with "there is no unique or exclusion constraint matching the ON
 * CONFLICT specification", which is a 500 for a tag the author simply
 * typed.
 *
 * It is a function rather than a method so that the SQL can be compiled
 * and read without a database, which is the only way to catch this.
 *
 * The statement is built without a client: Prisma compiles the SQL on its
 * own, and the caller runs the statement on the transaction it already
 * holds.
 */
export function insertTagQuery(
  values: {
    slug: string;
    display_name: string;
    kind: TagKind;
    is_canonical: boolean;
  },
  userId: string,
): Prisma.Sql {
  const stamp = createStamp(userId);

  const statement = Prisma.sql`
    insert into "tags" ("slug", "display_name", "kind", "is_canonical", "created_at", "created_by", "updated_at", "updated_by")
    values (${values.slug}, ${values.display_name}, ${values.kind}, ${values.is_canonical}, ${stamp.created_at}, ${stamp.created_by}, ${stamp.updated_at}, ${stamp.updated_by})
    on conflict ("slug") where "deleted_at" is null do nothing
    returning "id"
  `;

  return statement;
}

/**
 * Data access for the `tags` table.
 *
 * The taxonomy is read by everybody (it is a filter dimension, not a secret)
 * so the reads here do not open a user transaction. The *writes* do, because
 * the write policy checks the caller's role.
 */
@Injectable()
export class TagRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * Every tag, with how many articles are filed under it.
   *
   * The count is of the articles that are still there. An article is
   * deleted by a stamp, so the link to it survives, and a count that
   * included those links would tell the curator that a tag covers twelve
   * articles when all twelve have been deleted.
   */
  async list(): Promise<TagWithUsage[]> {
    /**
     * The count is a filtered aggregate over two joins, so the statement
     * is written by hand.
     *
     * The articles are joined rather than filtered through the link: a
     * link to an article the reader may not see is still a link to an
     * article that is there, and the count is of the articles that are
     * still there. Only the articles that are deleted by a stamp are left
     * out, because the link to them survives the deletion and would
     * tell the curator that a tag covers twelve articles when all twelve
     * have been deleted.
     */
    return this.db.$queryRaw<TagWithUsage[]>`
      SELECT tags.id,
             tags.slug,
             tags.display_name,
             tags.kind,
             tags.is_canonical,
             count(article_tags.article_id)
               FILTER (WHERE article_tags.deleted_at IS NULL AND articles.deleted_at IS NULL)::int AS usage
        FROM tags
        LEFT JOIN article_tags ON article_tags.tag_id = tags.id
        LEFT JOIN articles ON articles.id = article_tags.article_id
       WHERE tags.deleted_at IS NULL
       GROUP BY tags.id, tags.slug, tags.display_name, tags.kind, tags.is_canonical
       ORDER BY tags.kind, tags.display_name
    `;
  }

  /**
   * One tag.
   */
  async findById(
    user: AuthenticatedUser,
    id: string,
  ): Promise<
    | Pick<TagSelect, 'id' | 'slug' | 'display_name' | 'kind' | 'is_canonical'>
    | undefined
  > {
    const row = await withUser(this.db, user.id, (tx) =>
      tx.tags.findFirst({
        where: { deleted_at: null, id },
        select: {
          id: true,
          slug: true,
          display_name: true,
          kind: true,
          is_canonical: true,
        },
      }),
    );

    return row ?? undefined;
  }

  /**
   * A tag by its slug.
   */
  async findBySlug(
    user: AuthenticatedUser,
    slug: string,
  ): Promise<
    | Pick<TagSelect, 'id' | 'slug' | 'display_name' | 'kind' | 'is_canonical'>
    | undefined
  > {
    const row = await withUser(this.db, user.id, (tx) =>
      tx.tags.findFirst({
        where: { deleted_at: null, slug },
        select: {
          id: true,
          slug: true,
          display_name: true,
          kind: true,
          is_canonical: true,
        },
      }),
    );

    return row ?? undefined;
  }

  /**
   * The canonical tags, ranked by how alike they are to a slug.
   *
   * The detector uses this to offer the canonical tag instead of a
   * spelling that only looks like it. Only canonical tags are considered,
   * so that free-form tags do not shadow one another.
   *
   * The similarity is a function of two values rather than a column, so it
   * cannot be part of a typed query. The whole statement is raw SQL.
   */
  async canonicalBySimilarity(
    user: AuthenticatedUser,
    slug: string,
  ): Promise<{ id: string; slug: string; display_name: string; sim: number } | undefined> {
    const rows = await withUser(this.db, user.id, (tx) =>
      tx.$queryRaw<{ id: string; slug: string; display_name: string; sim: number }[]>`
        SELECT id,
               slug,
               display_name,
               similarity(tags.slug, ${slug}) AS sim
          FROM tags
         WHERE deleted_at IS NULL
           AND is_canonical
         ORDER BY sim DESC
         LIMIT 1
      `,
    );

    const row = rows[0];
    return row ? { ...row, sim: Number(row.sim ?? 0) } : undefined;
  }

  /**
   * The free-form tags that resemble a curated one: the curator's worklist.
   *
   * The threshold is deliberately lower than the one used when suggesting
   * a canonical tag to an author: this list is a curator's worklist, and
   * they should see the borderline cases too.
   *
   * A pair a curator has already decided about is not asked about again: the
   * ignored ones are left out.
   */
  async nearDuplicates(): Promise<TagNearDuplicateRow[]> {
    return this.db.$queryRaw<TagNearDuplicateRow[]>`
      SELECT t.id,
             t.slug,
             t.display_name,
             t.kind,
             t.is_canonical,
             c.id AS canonical_id,
             c.slug AS canonical_slug,
             c.display_name AS canonical_display_name,
             c.kind AS canonical_kind,
             c.is_canonical AS canonical_is_canonical,
             c.similarity
        FROM tags t
        CROSS JOIN LATERAL (
          SELECT cc.id,
                 cc.slug,
                 cc.display_name,
                 cc.kind,
                 cc.is_canonical,
                 similarity(t.slug, cc.slug) AS similarity
            FROM tags cc
           WHERE cc.is_canonical
             AND cc.id <> t.id
             AND cc.deleted_at IS NULL
           ORDER BY similarity(t.slug, cc.slug) DESC
           LIMIT 1
        ) c
       WHERE NOT t.is_canonical
         AND t.deleted_at IS NULL
         AND c.similarity >= ${TAG_NEAR_DUPLICATE_THRESHOLD}
         AND NOT EXISTS (
           SELECT 1 FROM tag_similarity_ignores i
            WHERE i.tag_id = t.id
              AND i.canonical_tag_id = c.id
              AND i.deleted_at IS NULL
         )
       ORDER BY c.similarity DESC, t.slug
    `;
  }

  /**
   * The ids of the tags with these slugs.
   *
   * Used by the search, which filters by tag and needs the ids before it
   * can ask the database about the articles.
   */
  async idsForSlugs(slugs: string[]): Promise<string[]> {
    if (slugs.length === 0) return [];

    const rows = await this.db.tags.findMany({
      where: { deleted_at: null, slug: { in: slugs } },
      select: { id: true },
    });

    return rows.map((row) => row.id);
  }

  /**
   * A new tag.
   *
   * The empty id means somebody else got there first, and the caller
   * reads the tag that won.
   */
  async create(
    user: AuthenticatedUser,
    values: {
      slug: string;
      display_name: string;
      kind: TagKind;
      is_canonical: boolean;
    },
  ): Promise<{ id: string }> {
    const rows = await withUser(this.db, user.id, (tx) =>
      tx.$queryRaw<{ id: string }[]>(insertTagQuery(values, user.id)),
    );

    return rows[0] ?? { id: '' };
  }

  /**
   * The columns a tag may be changed by.
   *
   * Prisma's unchecked update input accepts every column of the table,
   * the primary key among them, so a patch that carried an `id` would
   * rewrite the row's identity. The caller builds the patch from named
   * fields, so this is the belt to that pair of braces.
   */
  async update(
    user: AuthenticatedUser,
    id: string,
    patch: {
      slug?: string;
      display_name?: string;
      kind?: TagKind;
      is_canonical?: boolean;
    },
  ): Promise<
    | Pick<TagSelect, 'id' | 'slug' | 'display_name' | 'kind' | 'is_canonical'>
    | undefined
  > {
    const row = await withUser(this.db, user.id, async (tx) => {
      /**
       * A deleted tag is not there to be changed.
       *
       * The write policy lets the person who deleted a row write to it
       * afterwards, so that a deletion can be undone by the hand that
       * made it. Without this predicate a tag that has been deleted
       * could still be renamed or promoted, and the change would be
       * written to a row that no list shows.
       *
       * The write is a `updateMany` rather than an `update`, because the
       * predicate above is not a unique key: a single update would have
       * to be keyed on the id alone, and would write to a deleted row.
       * The row is read back afterwards, in the same transaction.
       */
      const { count } = await tx.tags.updateMany({
        where: { id, deleted_at: null },
        data: { ...patch, ...updateStamp(user.id) } as Prisma.tagsUncheckedUpdateInput,
      });

      if (count === 0) return undefined;

      return (
        (await tx.tags.findFirst({
          where: { id, deleted_at: null },
          select: {
            id: true,
            slug: true,
            display_name: true,
            kind: true,
            is_canonical: true,
          },
        })) ?? undefined
      );
    });

    return row;
  }

  /**
   * Delete a tag.
   *
   * The row is kept, stamped, and hidden, so the removal is on the record
   * rather than only the absence of the row.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      /**
       * A tag that is not there is not an error: the removal is a stamp,
       * and stamping nothing changes nothing.
       */
      tx.tags.updateMany({
        where: { id },
        data: deleteStamp(user.id),
      }),
    );
  }
}
