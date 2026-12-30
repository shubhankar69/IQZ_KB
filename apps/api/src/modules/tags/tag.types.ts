import type { DetectedTag } from '@iqz-kb/shared';

/**
 * The taxonomy's domain types.
 */

/**
 * A tag the detector proposes, and what the taxonomy already knows about
 * it.
 *
 * The detector either found an existing tag, found a canonical tag it
 * closely resembles, or found something new. Those are three different
 * things for the author to be shown, and they are one type because the
 * editor handles them together.
 */
export interface DetectedTagWithExisting extends DetectedTag {
  /** Set when an existing tag already covers this suggestion. */
  existingTagId?: string;
  /** Set when the suggestion is a near-duplicate of a canonical tag. */
  nearDuplicateOf?: string;
  nearDuplicateId?: string;
}
