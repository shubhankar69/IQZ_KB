import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { withUser } from '../../db/database';
import { createStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `tag_aliases` table, the map from a spelling that was
 * merged away to the tag it now belongs to.
 *
 * The alias is recorded by *slug*, not by the tag row it used to be:
 * the merge deletes that row, and an alias that goes with it records
 * nothing.
 */
@Injectable()
export class TagAliasRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The canonical tag a spelling resolves to.
   *
   * The alias points at a tag, and that tag may since have been deleted.
   * A tag is deleted by a stamp, so the alias row survives it, and an
   * alias that resolved to a deleted tag would file an article under a
   * tag that appears in no taxonomy list.
   */
  async findCanonicalId(
    user: AuthenticatedUser,
    aliasSlug: string,
  ): Promise<string | undefined> {
    const row = await withUser(this.db, user.id, (tx) =>
      tx.tag_aliases.findFirst({
        where: {
          deleted_at: null,
          alias_slug: aliasSlug,
          tags: { deleted_at: null },
        },
        select: { canonical_tag_id: true },
      }),
    );

    return row?.canonical_tag_id;
  }

  /**
   * The aliases that point at a tag.
   *
   * The other end of the alias, which `findCanonicalId` does not have:
   * that one asks what a spelling resolves to, this one asks what
   * resolves to a tag.
   *
   * It is what a tag cannot be deleted while. The alias records a name
   * rather than a row, so the alias row survives the deletion of the tag
   * it names, and `findCanonicalId` filters on that tag's `deleted_at`.
   * The spelling then resolves to nothing, and the next article that
   * uses it is filed under a brand new free-form tag that appears in no
   * taxonomy list.
   */
  async findForCanonical(
    user: AuthenticatedUser,
    canonicalTagId: string,
  ): Promise<string[]> {
    const rows = await withUser(this.db, user.id, (tx) =>
      tx.tag_aliases.findMany({
        where: { deleted_at: null, canonical_tag_id: canonicalTagId },
        select: { alias_slug: true },
      }),
    );

    return rows.map((row) => row.alias_slug);
  }

  /**
   * Record an alias.
   */
  async create(
    user: AuthenticatedUser,
    aliasSlug: string,
    canonicalTagId: string,
  ): Promise<void> {
    await withUser(this.db, user.id, (tx) =>
      /**
       * The alias is written with `createMany` and a skipped duplicate,
       * because the pair is the primary key: an alias that is already
       * recorded is the same alias, and recording it again changes
       * nothing.
       */
      tx.tag_aliases.createMany({
        data: [
          {
            alias_slug: aliasSlug,
            canonical_tag_id: canonicalTagId,
            ...createStamp(user.id),
          },
        ],
        skipDuplicates: true,
      }),
    );
  }
}
