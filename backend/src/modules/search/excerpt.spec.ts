import { describe, expect, it } from 'vitest';
import { HIGHLIGHT_END, HIGHLIGHT_START, toExcerptSegments } from './excerpt';

/**
 * The excerpt.
 *
 * The rule under test is the one about what an excerpt is: it is text.
 *
 * An excerpt is an author's own words, taken out of an article they
 * wrote, and it is rendered in somebody else's browser. The failure this
 * guards against is that excerpt being treated as markup: an author
 * writes a tag into their symptom, the tag reaches the reader's page,
 * and the browser acts on it.
 *
 * So the excerpt leaves the API as pieces of text and a flag saying
 * which pieces matched, and the client renders the pieces as text. There
 * is no markup anywhere in the path, so there is nothing for an author
 * to escape from.
 */

describe('splitting an excerpt into its pieces', () => {
  it('marks the words that matched', () => {
    const segments = toExcerptSegments(
      `${HIGHLIGHT_START}pool${HIGHLIGHT_END} exhausted`,
    );

    expect(segments).toEqual([
      { text: 'pool', matched: true },
      { text: ' exhausted', matched: false },
    ]);
  });

  it('keeps the words between two matches as one piece', () => {
    const segments = toExcerptSegments(
      `${HIGHLIGHT_START}pool${HIGHLIGHT_END} is ${HIGHLIGHT_START}exhausted${HIGHLIGHT_END}`,
    );

    expect(segments).toEqual([
      { text: 'pool', matched: true },
      { text: ' is ', matched: false },
      { text: 'exhausted', matched: true },
    ]);
  });

  it('leaves a text with no matches as one unmatched piece', () => {
    expect(toExcerptSegments('pool exhausted')).toEqual([
      { text: 'pool exhausted', matched: false },
    ]);
  });

  it('drops the empty pieces the markers leave behind', () => {
    const segments = toExcerptSegments(
      `${HIGHLIGHT_START}${HIGHLIGHT_END}text${HIGHLIGHT_START}${HIGHLIGHT_END}`,
    );

    expect(segments).toEqual([{ text: 'text', matched: false }]);
  });

  it('returns nothing for an empty excerpt', () => {
    expect(toExcerptSegments('')).toEqual([]);
  });

  /**
   * The markers are the boundary between the API and the database, and
   * they are stripped out of the text before the search runs. So a piece
   * boundary in the excerpt is always a real one, and the text of a piece
   * is always the author's.
   */
  it('does not treat a tag in the text as a boundary', () => {
    const segments = toExcerptSegments('<img src=x onerror="alert(1)">');

    expect(segments).toEqual([
      { text: '<img src=x onerror="alert(1)">', matched: false },
    ]);
  });

  it('keeps a tag in the text as the characters the author wrote', () => {
    const segments = toExcerptSegments(
      `${HIGHLIGHT_START}pool${HIGHLIGHT_END} <script>alert(1)</script>`,
    );

    expect(segments).toEqual([
      { text: 'pool', matched: true },
      { text: ' <script>alert(1)</script>', matched: false },
    ]);
  });

  /**
   * The markers cannot appear in the text, because they are stripped
   * before the search runs. These two cases are therefore unreachable
   * in practice, and they are handled rather than assumed away: a
   * marker with nothing to close it ends the matched run where it is.
   */
  it('ends the matched run at a marker that closes nothing', () => {
    const segments = toExcerptSegments(`pool ${HIGHLIGHT_START}exhausted`);

    expect(segments).toEqual([
      { text: 'pool ', matched: false },
      { text: 'exhausted', matched: true },
    ]);
  });

  it('closes the matched run at a marker that opens nothing', () => {
    const segments = toExcerptSegments(`pool${HIGHLIGHT_END} exhausted`);

    // There was no matched run to close, so the text before it was
    // never matched and the marker does not make it so.
    expect(segments).toEqual([
      { text: 'pool', matched: false },
      { text: ' exhausted', matched: false },
    ]);
  });
});
