import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { TagKind } from '@iqz-kb/shared';
import type { Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp } from '../../db/audit-columns';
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
  constructor(private readonly db: Kysely<Database>) {}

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
    await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('tag_similarity_ignores')
        .values({
          tag_id: tagId,
          canonical_tag_id: canonicalTagId,
          ...createStamp(user.id),
        })
        .onConflict((oc) =>
          oc
            .columns(['tag_id', 'canonical_tag_id'])
            .doUpdateSet({ deleted_at: null, deleted_by: null, updated_at: new Date(), updated_by: user.id }),
        )
        .execute(),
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
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('tag_similarity_ignores')
        .set(deleteStamp(user.id))
        .where('tag_id', '=', tagId)
        .where('canonical_tag_id', '=', canonicalTagId)
        .execute(),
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
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('tag_similarity_ignores')
        .where('tag_similarity_ignores.deleted_at', 'is', null)
        .innerJoin('tags as free', 'free.id', 'tag_similarity_ignores.tag_id')
        .innerJoin('tags as curated', 'curated.id', 'tag_similarity_ignores.canonical_tag_id')
        .where('free.deleted_at', 'is', null)
        .where('curated.deleted_at', 'is', null)
        .select([
          'free.id as free_id',
          'free.slug as free_slug',
          'free.display_name as free_display_name',
          'free.kind as free_kind',
          'free.is_canonical as free_is_canonical',
          'curated.id as canonical_id',
          'curated.slug as canonical_slug',
          'curated.display_name as canonical_display_name',
          'curated.kind as canonical_kind',
          'curated.is_canonical as canonical_is_canonical',
        ])
        .orderBy('free.display_name')
        .execute(),
    );
  }
}
