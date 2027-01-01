import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  requiresNote,
  type Article,
  type VerificationOutcome,
} from '../../shared';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { queryKeys } from '../../lib/query-keys';
import { VERIFICATION_OPTIONS } from '../../lib/lookups';
import { Button } from '../ui/button';
import { Section } from '../ui/section';
import { cn } from '../../lib/cn';

/**
 * "Did this fix work?"
 *
 * One tap, straight from the article. It is the highest-value thing a
 * reader can do, and it is the signal the ranking depends on.
 *
 * "Worked" stays one tap. The other two answers are a claim that the
 * article is wrong, and a claim without a reason is not something the
 * author can act on, so choosing one asks the reader to say what
 * happened. The note is written in the one box the page has, below the
 * buttons, and the verdict is recorded when it is sent.
 *
 * What the readers said about it is not shown here: it belongs with the
 * discussion, under the comments, where the author reads it.
 */
export function VerificationPanel({
  article,
  canVerify,
  mine,
  pendingOutcome,
  onRequireNote,
  onCancelNote,
}: {
  article: Article;
  /** Whether this reader is allowed to verify. */
  canVerify: boolean;
  /**
   * This reader's own outcome, if they have verified before.
   *
   * `undefined` means the summary has not loaded yet, which is different
   * from `null`: that means they have not verified. Only the second one
   * deserves the prompt.
   */
  mine?: VerificationOutcome | null;
  /** The answer waiting for its note, if one is. */
  pendingOutcome?: VerificationOutcome | null;
  /** Called when an answer that needs a reason is chosen. */
  onRequireNote: (outcome: VerificationOutcome) => void;
  /** Called when the reader changes their mind about answering. */
  onCancelNote: () => void;
}) {
  const queryClient = useQueryClient();

  const verify = useMutation({
    mutationFn: (input: { outcome: VerificationOutcome; note: string }) =>
      api.verify(article.id, input.outcome, input.note),
    onSuccess: () => {
      onCancelNote();
      void queryClient.invalidateQueries({ queryKey: queryKeys.verificationEither(article.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.article(article.slug) });
    },
  });

  /**
   * Choosing an answer.
   *
   * The ones that need a reason ask for it first; the one that does not
   * is recorded straight away, because a reader confirming a fix should
   * not have to write anything to be useful.
   */
  const choose = (outcome: VerificationOutcome) => {
    if (requiresNote(outcome)) {
      onRequireNote(outcome);
      return;
    }

    onCancelNote();
    verify.mutate({ outcome, note: '' });
  };

  return (
    <Section title="Did this fix work?">
      <div className="flex flex-wrap gap-2">
        {VERIFICATION_OPTIONS.map((outcome) => (
          <Button
            key={outcome.value}
            variant="outline"
            size="sm"
            className={cn(
              'text-sm',
              outcome.className,
              mine === outcome.value && 'ring-2 ring-ring',
            )}
            disabled={!canVerify || verify.isPending}
            onClick={() => choose(outcome.value)}
          >
            {outcome.label}
          </Button>
        ))}
      </div>

      {pendingOutcome && (
        <p className="mt-2 text-xs text-muted-foreground">
          Say what happened in the note below: it is required to record this.{' '}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            onClick={onCancelNote}
          >
            Cancel
          </button>
        </p>
      )}

      {mine === null && (
        <p className="mt-2 text-xs text-muted-foreground">You have not verified this fix yet.</p>
      )}

      {/**
       * A refused verdict says so.
       *
       * The mutation used to fail silently. The answer was chosen, the
       * API refused it, and the panel went back to its idle state with
       * the buttons looking exactly as they had: the reader had no way
       * of knowing that nothing had been recorded.
       */}
      {verify.isError && (
        <p className="mt-2 text-xs text-destructive">{errorMessage(verify.error)}</p>
      )}
    </Section>
  );
}
