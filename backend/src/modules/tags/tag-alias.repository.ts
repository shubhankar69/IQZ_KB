import { Injectable } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { Database } from '../../db/types';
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
  constructor(private readonly db: Kysely<Database>) {}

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
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('tag_aliases')
        .where('tag_aliases.deleted_at', 'is', null)
        .innerJoin('tags', 'tags.id', 'tag_aliases.canonical_tag_id')
        .where('tags.deleted_at', 'is', null)
        .select('tag_aliases.canonical_tag_id')
        .where('alias_slug', '=', aliasSlug)
        .execute(),
    );

    return rows[0]?.canonical_tag_id;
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
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('tag_aliases')
        .where('tag_aliases.deleted_at', 'is', null)
        .select('alias_slug')
        .where('canonical_tag_id', '=', canonicalTagId)
        .execute(),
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
    await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('tag_aliases')
        .values({
          alias_slug: aliasSlug,
          canonical_tag_id: canonicalTagId,
          ...createStamp(user.id),
        })
        .onConflict((oc) => oc.columns(['alias_slug', 'canonical_tag_id']).doNothing())
        .execute(),
    );
  }
}
