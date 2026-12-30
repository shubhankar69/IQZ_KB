import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import type { ExcerptSegment } from '@iqz-kb/shared';
import { Excerpt } from './Excerpt';

/**
 * The excerpt.
 *
 * The rule under test is the one about what an excerpt is: it is text.
 *
 * An excerpt is an author's own words, shown in somebody else's browser.
 * The failure this guards against is that excerpt being read as markup:
 * an author writes a tag into their symptom, the tag reaches the
 * reader's page as a tag, and the browser acts on it.
 *
 * The excerpt is rendered as text nodes, so there is nothing for a tag
 * to escape from. These tests put a tag in and check that it comes out
 * as the characters it was written as.
 */

/** The tags an author could put into a symptom to try to run code. */
const PAYLOADS = [
  '<img src=x onerror="alert(1)">',
  '<script>alert(document.cookie)</script>',
  '<svg/onload=alert(1)>',
  '<iframe src="javascript:alert(1)"></iframe>',
  '<a href="javascript:alert(1)">click</a>',
  '</mark><img src=x onerror=alert(1)>',
];

describe('the excerpt on a result card', () => {
  it('shows the text of an unmatched piece as it was written', () => {
    const segments: ExcerptSegment[] = [{ text: 'HikariCP refused connections', matched: false }];

    const { container } = render(<Excerpt segments={segments} />);

    expect(container.textContent).toBe('HikariCP refused connections');
  });

  it('emphasises the pieces that matched', () => {
    const segments: ExcerptSegment[] = [
      { text: 'pool', matched: true },
      { text: ' exhausted', matched: false },
    ];

    const { container } = render(<Excerpt segments={segments} />);

    expect(container.querySelector('b')?.textContent).toBe('pool');
    expect(container.textContent).toBe('pool exhausted');
  });

  it.each(PAYLOADS)('shows %s as text rather than as markup', (payload) => {
    const segments: ExcerptSegment[] = [{ text: payload, matched: false }];

    const { container } = render(<Excerpt segments={segments} />);

    // The payload is in the document as the characters it was written as.
    expect(container.textContent).toContain(payload);

    // And the browser did not make anything of it: no element was
    // created from the text, and nothing that runs was added to the page.
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
  });

  it('does not run a payload that arrives inside a matched piece', () => {
    const segments: ExcerptSegment[] = [
      { text: 'pool', matched: true },
      { text: ' <img src=x onerror="alert(1)">', matched: false },
    ];

    const { container } = render(<Excerpt segments={segments} />);

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it('renders nothing for an empty excerpt', () => {
    const { container } = render(<Excerpt segments={[]} />);

    expect(container.textContent).toBe('');
  });
});
