import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { TagKind } from '../../shared';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp, undeleteStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `tag_similarity_ignores` table, the pairs a curator
 * has decided are not duplicates worth merging.
 *
 * The record is a *pair* and not a tag: a free-form tag can resemble one
 * curated tag and be nothing like another, and ignoring one of them says
 * nothing about the other.
 */
@Injectable()
export class TagSimilarityRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * Record that a pair is not a duplicate worth merging.
   *
   * A pair that was ignored before is brought back rather than refused:
   * it is the same decision, made again.
   */
  async ignore(
    user: AuthenticatedUser,
    tagId: string,
    canonicalTagId: string,
  ): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      /**
       * The pair is the primary key, so the write is an upsert: the row is
       * written when it is not there, and brought back when it is.
       */
      tx.tag_similarity_ignores.upsert({
        where: {
          tag_id_canonical_tag_id: {
            tag_id: tagId,
            canonical_tag_id: canonicalTagId,
          },
        },
        create: {
          tag_id: tagId,
          canonical_tag_id: canonicalTagId,
          ...createStamp(user.id),
        },
        update: undeleteStamp(user.id),
      }),
    );
  }

  /**
   * Take a pair back off the ignored list.
   *
   * The row is kept (it is stamped, and the policies hide it) so that the
   * reversal is on the record too.
   */
  async unignore(
    user: AuthenticatedUser,
    tagId: string,
    canonicalTagId: string,
  ): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      tx.tag_similarity_ignores.updateMany({
        where: { tag_id: tagId, canonical_tag_id: canonicalTagId },
        data: deleteStamp(user.id),
      }),
    );
  }

  /**
   * The pairs that are currently ignored, with the tags on either side.
   */
  async list(
    user: AuthenticatedUser,
  ): Promise<
    Array<{
      free_id: string;
      free_slug: string;
      free_display_name: string;
      free_kind: TagKind;
      free_is_canonical: boolean;
      canonical_id: string;
      canonical_slug: string;
      canonical_display_name: string;
      canonical_kind: TagKind;
      canonical_is_canonical: boolean;
    }>
  > {
    const rows = await withUser(this.db, user.id, (tx) =>
      tx.tag_similarity_ignores.findMany({
        where: {
          deleted_at: null,
          /**
           * The two ends of the pair. The relation names are long because
           * the same table is joined twice, and they say which end is
           * which.
           */
          tags_tag_similarity_ignores_tag_idTotags: { deleted_at: null },
          tags_tag_similarity_ignores_canonical_tag_idTotags: { deleted_at: null },
        },
        select: {
          tags_tag_similarity_ignores_tag_idTotags: {
            select: {
              id: true,
              slug: true,
              display_name: true,
              kind: true,
              is_canonical: true,
            },
          },
          tags_tag_similarity_ignores_canonical_tag_idTotags: {
            select: {
              id: true,
              slug: true,
              display_name: true,
              kind: true,
              is_canonical: true,
            },
          },
        },
        orderBy: {
          tags_tag_similarity_ignores_tag_idTotags: { display_name: 'asc' },
        },
      }),
    );

    return rows.map((row) => {
      const free = row.tags_tag_similarity_ignores_tag_idTotags;
      const curated = row.tags_tag_similarity_ignores_canonical_tag_idTotags;

      return {
        free_id: free.id,
        free_slug: free.slug,
        free_display_name: free.display_name,
        free_kind: free.kind,
        free_is_canonical: free.is_canonical,
        canonical_id: curated.id,
        canonical_slug: curated.slug,
        canonical_display_name: curated.display_name,
        canonical_kind: curated.kind,
        canonical_is_canonical: curated.is_canonical,
      };
    });
  }
}
