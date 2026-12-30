import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  canContribute,
  requiresNote,
  VERIFICATION_OUTCOME_LABELS,
  type ArticleSummary,
  type VerificationOutcome,
} from '@iqz-kb/shared';
import { api } from '../../lib/api';
import { useSession } from '../../lib/auth';
import { articleKeys, queryKeys } from '../../lib/query-keys';
import { invalidate } from '../../lib/query';
import { VERIFICATION_OPTIONS } from '../../lib/lookups';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';
import { Button } from '../ui/button';
import { Input } from '../ui/form';

/**
 * "Did this work?", answered from the result list.
 *
 * A developer who searched with a stack trace, found the fix and tried it
 * is standing in the search results, not on the article. This is the place
 * the loop closes: the verdict is one tap away from the list, and it is
 * the signal the ranking and the success rate are built on.
 *
 * The rule is the article page's rule, from the same shared function:
 * "Worked" is one tap, and the two answers that say the article is wrong
 * have to say why. On the page the reason is written in the comment box;
 * here it is asked for in a line of its own, because a card has no box to
 * borrow.
 *
 * What the reader already said comes with the result (`myOutcome`), so a
 * fix they have verified shows their verdict rather than asking again. A
 * reader who may not verify sees nothing: a list of twenty cards with
 * three dead buttons each is noise.
 */
export function VerifyFixButtons({ article }: { article: ArticleSummary }) {
  const { user } = useSession();
  const queryClient = useQueryClient();

  /** The answer waiting for its note, if one is. */
  const [pendingOutcome, setPendingOutcome] = useState<VerificationOutcome | null>(null);
  const [note, setNote] = useState('');

  const verify = useMutation({
    mutationFn: (input: { outcome: VerificationOutcome; note: string }) =>
      api.verify(article.id, input.outcome, input.note),
    onSuccess: () => {
      setPendingOutcome(null);
      setNote('');
      // The result list carries the counts and the reader's own verdict,
      // so the list is what goes stale. The article page's copy of the
      // same thing goes with it.
      invalidate(queryClient, articleKeys.lists());
      void queryClient.invalidateQueries({ queryKey: queryKeys.verification(article.id) });
    },
  });

  if (!canContribute(user?.role)) return null;

  /** What this reader has said, the moment they say it. */
  const mine = verify.data?.mine ?? article.myOutcome ?? null;

  const choose = (outcome: VerificationOutcome) => {
    if (requiresNote(outcome)) {
      setPendingOutcome(outcome);
      return;
    }

    setPendingOutcome(null);
    verify.mutate({ outcome, note: '' });
  };

  return (
    <>
      <div role="group" aria-label="Did this fix work?" className="flex flex-wrap items-center gap-1.5">
        {VERIFICATION_OPTIONS.map((outcome) => (
          <Button
            key={outcome.value}
            variant="outline"
            size="sm"
            className={cn('h-7 px-2 text-2xs', outcome.className, mine === outcome.value && 'ring-2 ring-ring')}
            aria-pressed={mine === outcome.value}
            disabled={verify.isPending}
            onClick={() => choose(outcome.value)}
          >
            {outcome.label}
          </Button>
        ))}
        {mine && (
          <span className="ml-1 text-2xs text-muted-foreground">
            You said: {VERIFICATION_OUTCOME_LABELS[mine]}
          </span>
        )}
      </div>

      {pendingOutcome && (
        <form
          // Its own line. Where there is room, it goes after everything
          // else, so the copy button stays beside the verdict rather than
          // being pushed down by a question it has nothing to do with.
          // Where there is not, it follows the button that asked for it.
          className="flex basis-full flex-wrap items-center gap-1.5 sm:order-last"
          onSubmit={(event) => {
            event.preventDefault();
            verify.mutate({ outcome: pendingOutcome, note });
          }}
        >
          <Input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="What happened? A note is required."
            aria-label="What happened?"
            autoFocus
            className="h-7 min-w-0 flex-1 text-xs"
          />
          <Button type="submit" size="sm" className="h-7" disabled={!note.trim() || verify.isPending}>
            Send
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7"
            onClick={() => setPendingOutcome(null)}
          >
            Cancel
          </Button>
        </form>
      )}

      {verify.isError && (
        <p role="alert" className="basis-full text-2xs text-destructive">
          {errorMessage(verify.error)}
        </p>
      )}
    </>
  );
}
