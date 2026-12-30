import { useState } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';

/**
 * Whether an image source points at the app itself.
 *
 * An article body is written by a contributor, and the browser of every
 * reader fetches whatever that body points at. An image pointing at
 * another origin is therefore a beacon: it tells that origin who read
 * the article, when they read it, and from where, and the reader never
 * sees it happen.
 *
 * So only the app's own origin is allowed. An attachment served by the
 * API under `/api/attachments/...` is a relative path and is therefore
 * the app's own origin already. A data URL carries the picture with it
 * and never touches the network.
 */
function isOwnSource(source: string): boolean {
  const value = source.trim();

  if (value === '') return false;

  // A data URL is the picture itself, so there is no request to make.
  if (/^data:/i.test(value)) return true;

  /**
   * A protocol-relative URL has no scheme of its own but it does have
   * a host, and that host is not ours. `//elsewhere.example/beacon.gif`
   * is the same request as `https://elsewhere.example/beacon.gif`.
   */
  if (value.startsWith('//')) return false;

  /**
   * A URL with no scheme at all is relative to the page, so the app
   * serves it.
   */
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return true;

  /**
   * Everything else is absolute, and it has to be our own origin to be
   * allowed.
   */
  try {
    return new URL(value).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * The URLs that reach the rendered article.
 *
 * The key is the attribute the URL belongs to: `src` for an image,
 * `href` for a link. An image is fetched without the reader asking for
 * it, so it is held to the app's own origin and anything else is
 * emptied. A link is only followed when the reader clicks it, and
 * react-markdown's own rules already refuse the dangerous schemes such
 * as `javascript:`, so links are left exactly as they were written.
 */
function safeUrl(url: string, key: string): string {
  if (key === 'src') {
    return isOwnSource(url) ? url : '';
  }

  return defaultUrlTransform(url);
}

/**
 * The place an image the app will not fetch leaves behind.
 *
 * The alternative is an `<img>` with no source, and an `<img>` with no
 * source still makes the browser ask for the page it is on. The text
 * that was written for the picture is more use to the reader than a
 * broken frame, so the alt text stands in for it.
 */
function BlockedImage({ alt }: { alt?: string }) {
  return (
    <span className="text-2xs text-muted-foreground italic">
      {alt && alt.trim() !== '' ? alt : 'Image not shown'}
    </span>
  );
}

/**
 * Copy button for a code block.
 *
 * The button reads the rendered `<pre>` rather than the React tree, which
 * keeps the markdown pipeline simple.
 */
function CopyButton() {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <button
      type="button"
      onClick={(event) => {
        const pre = event.currentTarget.parentElement?.querySelector('pre');
        const text = pre?.innerText ?? '';

        /**
         * The clipboard is not always there.
         *
         * `navigator.clipboard` does not exist in an insecure context, and
         * where it does exist the write can be refused. Without this the
         * call throws inside the click handler and the button does
         * nothing at all, which is the one thing a copy button must not
         * do silently. The sibling copy button in the article page
         * handles the same failure.
         */
        try {
          void navigator.clipboard
            .writeText(text)
            .then(() => {
              setCopied(true);
              setFailed(false);
              window.setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => setFailed(true));
        } catch {
          setFailed(true);
        }
      }}
      className="absolute top-2 right-2 z-10 rounded-control border border-border bg-card px-1.5 py-0.5 text-2xs text-muted-foreground opacity-0 transition-opacity duration-100 focus-visible:opacity-100 group-hover:opacity-100 hover:text-foreground"
    >
      {copied ? 'Copied' : failed ? 'Could not copy' : 'Copy'}
    </button>
  );
}

export function Markdown({ content }: { content: string }) {
  if (!content) return null;

  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        urlTransform={safeUrl}
        components={{
          pre: ({ children, ...props }) => (
            <div className="group relative">
              <CopyButton />
              <pre {...props}>{children}</pre>
            </div>
          ),
          a: ({ children, ...props }) => (
            <a {...props} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
          /**
           * An image from another origin is not rendered at all.
           *
           * The source has already been emptied by `safeUrl`, but the
           * element is replaced as well so that no `<img>` pointing
           * somewhere else is ever in the document, and so that the
           * reader sees the alt text rather than a broken frame.
           */
          img: ({ src, alt, title }) =>
            src && isOwnSource(src) ? (
              <img src={src} alt={alt ?? ''} title={title} loading="lazy" />
            ) : (
              <BlockedImage alt={alt} />
            ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
