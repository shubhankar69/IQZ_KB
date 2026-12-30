import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Markdown } from './Markdown';

/**
 * The article body.
 *
 * The body is written by a contributor and rendered for every reader,
 * so the rendering is where an untrusted URL becomes a request made on
 * the reader's behalf. These tests are about that boundary: what the
 * body may point the reader's browser at.
 */
describe('the article body', () => {
  /**
   * An image from somewhere else is not fetched.
   *
   * The body used to render any `<img>` a contributor wrote, so a one
   * pixel image on somebody else's server was fetched by every reader
   * of the article. That request tells the server who read the
   * article, when, and from where, and the reader never sees it
   * happen. There is no way to tell such an image from a real one by
   * looking at it.
   */
  it('does not render an image that points at another origin', () => {
    const { container } = render(<Markdown content="![](https://evil.example/beacon.gif)" />);

    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.innerHTML).not.toContain('evil.example');
  });

  it('does not render an image whose host is only implied', () => {
    // A protocol-relative URL has no scheme but it does have a host,
    // and the browser resolves it against the page's scheme.
    const { container } = render(<Markdown content="![](//evil.example/beacon.gif)" />);

    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.innerHTML).not.toContain('evil.example');
  });

  it('leaves the reader the text that was written for the picture', () => {
    render(<Markdown content="![a chart of the pool over time](https://evil.example/beacon.gif)" />);

    expect(screen.getByText('a chart of the pool over time')).toBeTruthy();
  });

  /**
   * The images the app serves itself still work.
   *
   * An attachment is served by the API under the app's own origin, so
   * the reader must still see it. A picture pasted into the body as a
   * data URL carries itself and never touches the network, so it is
   * allowed too.
   */
  it('renders an image the app serves itself', () => {
    const { container } = render(
      <Markdown content="![a diagram](/api/attachments/att-1/diagram.png)" />,
    );

    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('/api/attachments/att-1/diagram.png');
  });

  it('renders a picture carried by the body itself', () => {
    const { container } = render(
      <Markdown content="![a dot](data:image/gif;base64,R0lGODlhAQABAAAAACw=)" />,
    );

    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('data:image/gif;base64,R0lGODlhAQABAAAAACw=');
  });

  /**
   * A link is not a fetch.
   *
   * A link is only followed when the reader clicks it, so a link to
   * another origin is left alone. Holding images to the app's own
   * origin must not turn every reference in an article into a
   * dead link.
   */
  it('still renders a link to another origin', () => {
    render(<Markdown content="[the runbook](https://example.com/runbook)" />);

    const link = screen.getByRole('link', { name: 'the runbook' });
    expect(link.getAttribute('href')).toBe('https://example.com/runbook');
  });

  it('still renders the text of the body', () => {
    const { container } = render(<Markdown content="Restart the pool and watch it again." />);

    expect(container.textContent).toContain('Restart the pool and watch it again.');
  });
});
