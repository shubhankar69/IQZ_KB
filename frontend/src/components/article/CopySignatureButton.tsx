import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Button } from '../ui/button';

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * "Copy signature": the error signature, as it is, in one click.
 *
 * The fix is copied as a Markdown document, because the fix is prose with
 * code in it and the reader is filing a ticket. The signature is copied
 * raw, because the reader is pasting it into something that reads it as
 * text: a search box, a ticket, a chat to a colleague. A Markdown
 * wrapper around a stack trace makes it stop matching.
 */
export function CopySignatureButton({
  signature,
  className,
}: {
  signature: string;
  className?: string;
}) {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<number>();

  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(signature);
    } catch {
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
        onClick={() => void copy()}
      >
        {state === 'copied' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        {state === 'copied' ? 'Copied' : 'Copy signature'}
      </Button>
      {state === 'failed' && (
        <span role="alert" className="text-2xs text-destructive">
          Could not reach the clipboard. Select the signature and copy it by hand.
        </span>
      )}
    </span>
  );
}
