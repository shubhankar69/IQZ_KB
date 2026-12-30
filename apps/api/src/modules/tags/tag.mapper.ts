import type { Tag, TagKind, TagSource } from '@iqz-kb/shared';

/**
 * Turning tag rows into the shape the API returns.
 *
 * The same five fields are read from the `tags` table in six places: the
 * tag list, the tags of one article, the tags of many articles, a newly
 * created tag, and both sides of a near-duplicate pair. Building the DTO
 * in one place means a tag gains a field in one edit.
 */

/** The columns a tag row is read from. */
interface TagRow {
  id: string;
  slug: string;
  display_name: string;
  kind: TagKind;
  is_canonical: boolean;
}

/**
 * A tag row that carries the source of the link it is reached through.
 *
 * The source is a property of the link between an article and a tag, not
 * of the tag itself: the same tag can be the author's on one article and
 * the detector's on another. It is present when the tag was read through
 * `article_tags`, and absent when the tag was read on its own.
 */
interface TagRowWithSource extends TagRow {
  source?: TagSource;
}

export function toTag(row: TagRowWithSource): Tag {
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.display_name,
    kind: row.kind,
    isCanonical: row.is_canonical,
    ...(row.source ? { source: row.source } : {}),
  };
}
