import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { fixAsMarkdown } from '../../lib/fix-markdown';
import { cn } from '../../lib/cn';
import { Button } from '../ui/button';

type CopyState = 'idle' | 'loading' | 'copied' | 'failed';

/**
 * "Copy fix": the whole fix as Markdown, in one click.
 *
 * The code blocks on an article each have a copy button, which is right
 * for the reader who wants one snippet. It is wrong for the reader who is
 * writing a ticket: they want the fix whole, and copying block by block
 * loses the prose between the blocks that says which block goes where.
 *
 * Where the page already holds the fix (the article page) it is copied
 * from what is on screen. Where it does not (a result card) the article is
 * fetched on the click, so a list of twenty cards costs one request when a
 * reader asks for one fix rather than twenty up front.
 */
export function CopyFixButton({
  article,
  solutionMd,
  className,
}: {
  article: { id: string; slug: string; title: string };
  /** The fix, when the page already has it. Fetched on demand otherwise. */
  solutionMd?: string;
  className?: string;
}) {
  const [state, setState] = useState<CopyState>('idle');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number>();

  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    setState('loading');
    setError(null);

    let fix = solutionMd;

    if (fix === undefined) {
      try {
        const full = await api.article(article.id);

        /**
         * A `secret` article comes back with its body withheld, and the
         * API will not hand over the fix without the reader asking for it
         * on the article page, where the ask is recorded. Saying so beats
         * copying an empty fix.
         */
        if (full.contentRestricted || !full.solutionMd) {
          throw new Error('The fix is withheld here. Open the article and reveal it to copy it.');
        }

        fix = full.solutionMd;
      } catch (cause) {
        setError(errorMessage(cause));
        setState('failed');
        return;
      }
    }

    try {
      await navigator.clipboard.writeText(
        fixAsMarkdown({
          title: article.title,
          solutionMd: fix,
          url: `${window.location.origin}/articles/${article.slug}`,
        }),
      );
    } catch {
      setError('Could not reach the clipboard. Select the fix and copy it by hand.');
      setState('failed');
      return;
    }

    setState('copied');
    timer.current = window.setTimeout(() => setState('idle'), 1500);
  }

  return (
    <span className={cn('inline-flex flex-wrap items-center gap-2', className)}>
      <Button
        variant="outline"
        size="sm"
        className="h-7 px-2 text-2xs"
        disabled={state === 'loading'}
        onClick={() => void copy()}
      >
        {state === 'copied' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        {state === 'copied' ? 'Copied' : state === 'loading' ? 'Copying…' : 'Copy fix'}
      </Button>
      {error && (
        <span role="alert" className="text-2xs text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}
