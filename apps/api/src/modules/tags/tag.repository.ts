import { Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { TAG_NEAR_DUPLICATE_THRESHOLD, type TagKind } from '@iqz-kb/shared';
import type { Database, TagSelect } from '../../db/types';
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
 */
export function insertTagQuery(
  db: Kysely<Database>,
  values: {
    slug: string;
    display_name: string;
    kind: TagKind;
    is_canonical: boolean;
  },
  userId: string,
) {
  return db
    .insertInto('tags')
    .values({
      ...values,
      ...createStamp(userId),
    })
    .onConflict((oc) => oc.column('slug').where('deleted_at', 'is', null).doNothing())
    .returning('id');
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
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * Every tag, with how many articles are filed under it.
   *
   * The count is of the articles that are still there. An article is
   * deleted by a stamp, so the link to it survives, and a count that
   * included those links would tell the curator that a tag covers twelve
   * articles when all twelve have been deleted.
   */
  async list(): Promise<TagWithUsage[]> {
    return this.db
      .selectFrom('tags')
      .where('tags.deleted_at', 'is', null)
      .leftJoin('article_tags', 'article_tags.tag_id', 'tags.id')
      .leftJoin('articles', 'articles.id', 'article_tags.article_id')
      .select([
        'tags.id',
        'tags.slug',
        'tags.display_name',
        'tags.kind',
        'tags.is_canonical',
      ])
      .select((eb) =>
        eb.fn
          .count('article_tags.article_id')
          .filterWhere('article_tags.deleted_at', 'is', null)
          .filterWhere('articles.deleted_at', 'is', null)
          .as('usage'),
      )
      .groupBy(['tags.id', 'tags.slug', 'tags.display_name', 'tags.kind', 'tags.is_canonical'])
      .orderBy('tags.kind')
      .orderBy('tags.display_name')
      .execute();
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
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('tags')
        .where('tags.deleted_at', 'is', null)
        .select(['id', 'slug', 'display_name', 'kind', 'is_canonical'])
        .where('id', '=', id)
        .execute(),
    );

    return rows[0];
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
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('tags')
        .where('tags.deleted_at', 'is', null)
        .select(['id', 'slug', 'display_name', 'kind', 'is_canonical'])
        .where('slug', '=', slug)
        .execute(),
    );

    return rows[0];
  }

  /**
   * The canonical tags, ranked by how alike they are to a slug.
   *
   * The detector uses this to offer the canonical tag instead of a
   * spelling that only looks like it. Only canonical tags are considered,
   * so that free-form tags do not shadow one another.
   */
  async canonicalBySimilarity(
    user: AuthenticatedUser,
    slug: string,
  ): Promise<{ id: string; slug: string; display_name: string; sim: number } | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('tags')
        .where('tags.deleted_at', 'is', null)
        .select(['id', 'slug', 'display_name'])
        .select(sql<number>`similarity(tags.slug, ${slug})`.as('sim'))
        .where('is_canonical', '=', true)
        .orderBy('sim', 'desc')
        .limit(1)
        .execute(),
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
  async nearDuplicates(): Promise<
    Array<{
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
    }>
  > {
    const result = await sql<{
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
    }>`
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
    `.execute(this.db);

    return result.rows;
  }

  /**
   * The ids of the tags with these slugs.
   *
   * Used by the search, which filters by tag and needs the ids before it
   * can ask the database about the articles.
   */
  async idsForSlugs(slugs: string[]): Promise<string[]> {
    if (slugs.length === 0) return [];

    const rows = await this.db
      .selectFrom('tags')
      .where('tags.deleted_at', 'is', null)
      .select('id')
      .where('slug', 'in', slugs)
      .execute();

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
    const rows = await withUser(this.db, user.id, (trx) =>
      insertTagQuery(trx, values, user.id).execute(),
    );

    return rows[0] ?? { id: '' };
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    patch: Record<string, unknown>,
  ): Promise<
    | Pick<TagSelect, 'id' | 'slug' | 'display_name' | 'kind' | 'is_canonical'>
    | undefined
  > {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('tags')
        .set({ ...patch, ...updateStamp(user.id) })
        /**
         * A deleted tag is not there to be changed.
         *
         * The write policy lets the person who deleted a row write to it
         * afterwards, so that a deletion can be undone by the hand that
         * made it. Without this predicate a tag that has been deleted
         * could still be renamed or promoted, and the change would be
         * written to a row that no list shows.
         */
        .where('tags.deleted_at', 'is', null)
        .where('id', '=', id)
        .returning(['id', 'slug', 'display_name', 'kind', 'is_canonical'])
        .execute(),
    );

    return rows[0];
  }

  /**
   * Delete a tag.
   *
   * The row is kept, stamped, and hidden, so the removal is on the record
   * rather than only the absence of the row.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('tags')
        .set(deleteStamp(user.id))
        .where('id', '=', id)
        .execute(),
    );
  }
}
