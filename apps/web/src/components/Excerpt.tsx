import { Fragment } from 'react';
import type { ExcerptSegment } from '@iqz-kb/shared';

/**
 * An article's excerpt.
 *
 * The excerpt is text, and it is rendered as text. React escapes what it
 * puts in a text node, so whatever an author wrote is shown as the
 * characters they wrote, and never as markup the browser acts on.
 *
 * A search result's excerpt arrives split into the words that matched
 * and the words around them, and the matched ones are emphasised. The
 * split is done by the API, which is the only side that has to know what
 * the highlighting looks like: an author cannot put a tag in their
 * symptom and have it become one, because no tag is ever read as a tag.
 */
export function Excerpt({ segments }: { segments: ExcerptSegment[] }) {
  return (
    <>
      {segments.map((segment, index) =>
        segment.matched ? (
          <b key={index} className="font-medium text-foreground">
            {segment.text}
          </b>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}
