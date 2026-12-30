import type { ExcerptSegment } from '@iqz-kb/shared';

/**
 * The markers that say which words of an excerpt matched the query.
 *
 * `ts_headline` wraps the words that matched in a pair of markers, and
 * the markers have to be something that cannot appear in the text they
 * are marking. `<mark>` can: an author who writes `<mark>` into their
 * symptom makes the marker ambiguous, and a marker that is ambiguous is
 * a marker the parser has to guess about.
 *
 * So the markers are two characters from the Unicode private use area.
 * They are neither letters nor punctuation, so they do not turn up in
 * ordinary text, and any that do are stripped out of the excerpt before
 * the search runs (see `search-query.ts`), so an author cannot forge
 * one either.
 *
 * They are private to the API. The excerpt leaves the API as segments,
 * so the client never has to know what they are: it is told which
 * pieces matched and it renders them, and the text of a piece is text.
 */
export const HIGHLIGHT_START = '\uE000';
export const HIGHLIGHT_END = '\uE001';

/**
 * The options `ts_headline` is called with.
 *
 * The markers are passed as a parameter rather than written into the
 * SQL as a literal, so the two places that have to agree about them,
 * this one and the splitter below, cannot drift apart.
 */
export const HIGHLIGHT_OPTIONS = `MaxFragments=2,MaxWords=28,MinWords=10,StartSel=${HIGHLIGHT_START},StopSel=${HIGHLIGHT_END}`;

/**
 * Split a headline into the pieces that matched and the pieces that did
 * not.
 *
 * The headline comes out of the database with the matched words wrapped
 * in the markers above. This unwraps them: each piece is text, and the
 * client renders the pieces as text nodes, so whatever an author wrote
 * is shown as the characters they wrote rather than as markup the
 * browser acts on.
 *
 * The markers cannot appear in the text (they are stripped before the
 * search runs), so a piece boundary here is always a real one. The
 * stray-marker cases are handled anyway rather than assumed away: a
 * marker with nothing to close it ends the matched run where it is, and
 * the text after it is shown as it is.
 */
export function toExcerptSegments(headline: string): ExcerptSegment[] {
  const segments: ExcerptSegment[] = [];

  let text = '';
  let matched = false;

  const flush = () => {
    if (text) segments.push({ text, matched });
    text = '';
  };

  for (const character of headline) {
    if (character === HIGHLIGHT_START) {
      flush();
      matched = true;
    } else if (character === HIGHLIGHT_END) {
      flush();
      matched = false;
    } else {
      text += character;
    }
  }

  flush();

  return segments;
}
