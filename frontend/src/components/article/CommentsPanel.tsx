import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  canDeleteComment,
  VERIFICATION_OUTCOME_LABELS,
  type Comment,
  type VerificationNote,
  type VerificationOutcome,
} from '../../shared';
import { api } from '../../lib/api';
import { useSession } from '../../lib/auth';
import { errorMessage } from '../../lib/errors';
import { queryKeys } from '../../lib/query-keys';
import { Markdown } from '../Markdown';
import { Button } from '../ui/button';
import { Textarea } from '../ui/form';
import { Section } from '../ui/section';
import { RelativeTime } from '../ui/relative-time';

/**
 * The discussion on an article.
 *
 * Notes from other developers: did the fix apply cleanly, did you hit a
 * variation, is there a better way to do it.
 *
 * It is also where a verdict is explained. Choosing "didn't work" or "a
 * different cause" asks for a note, and this is the one box the page has
 * to write in: a second one on top of this would be two boxes asking
 * the same question. So while a verdict is waiting, this section becomes
 * the note box: it says what is being asked for.
 *
 * And what the readers said about the fix belongs here too. A note that
 * says the fix did not work is a reader telling the author why, and the
 * author reads it where they read everything else about the article,
 * not under the buttons, where it looked like a verdict of its own.
 */
export function CommentsPanel({
  articleId,
  articleSlug,
  comments,
  commentTotal,
  notes,
  canComment,
  pendingOutcome,
  onRecorded,
}: {
  articleId: string;
  /** The article's slug: its cache key, which the id is not. */
  articleSlug: string;
  comments: Comment[] | undefined;
  /** How many comments the thread holds in all, so a reader can see there is more. */
  commentTotal?: number;
  /** What the readers who said it did not work said about it. */
  notes?: VerificationNote[];
  /** Whether this reader may comment. */
  canComment: boolean;
  /** The verdict waiting for its note, if one is. */
  pendingOutcome?: VerificationOutcome | null;
  /** Called once the note has been recorded. */
  onRecorded?: () => void;
}) {
  const queryClient = useQueryClient();
  const { user } = useSession();
  const [comment, setComment] = useState('');
  const textarea = useRef<HTMLTextAreaElement>(null);

  /**
   * The note is asked for where the reader is already looking.
   *
   * The verdict is chosen above, and the answer is written below, so the
   * cursor is put in the box rather than left to be found.
   */
  useEffect(() => {
    if (pendingOutcome) textarea.current?.focus();
  }, [pendingOutcome]);

  const addComment = useMutation({
    mutationFn: () => api.addComment(articleId, comment),
    onSuccess: () => {
      setComment('');
      void queryClient.invalidateQueries({ queryKey: queryKeys.commentsEither(articleId) });
    },
  });

  /**
   * The verdict, recorded with the note that came with it.
   *
   * The note is the verdict's own record: it is shown under the buttons
   * with the answers, and not as a comment on the thread, so the same
   * words are not on the page twice.
   */
  const record = useMutation({
    mutationFn: () => api.verify(articleId, pendingOutcome!, comment),
    onSuccess: () => {
      setComment('');
      onRecorded?.();
      void queryClient.invalidateQueries({ queryKey: queryKeys.verificationEither(articleId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.article(articleSlug) });
    },
  });

  const asking = pendingOutcome ? VERIFICATION_OUTCOME_LABELS[pendingOutcome] : null;

  /**
   * Taking a comment off the thread.
   *
   * The thread is read by everybody, for as long as the article exists,
   * so a comment that should not be there has to be able to go. The
   * button is offered to the person who wrote it, and to a curator, and
   * to nobody else: the rule is the shared one, so the API refuses the
   * same people.
   */
  const removeComment = useMutation({
    mutationFn: (commentId: string) => api.deleteComment(articleId, commentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.commentsEither(articleId) });
    },
  });

  return (
    <Section title={asking ? 'What happened?' : 'Comments'}>
      {notes && notes.length > 0 && (
        <div className="mb-4">
          <p className="micro-label mb-1.5">Why it did not work</p>
          <ul className="space-y-3">
            {notes.map((entry) => (
              <li key={entry.id} className="border-l-2 border-border pl-3">
                <div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                  <strong className="text-foreground">{entry.authorName}</strong>
                  <RelativeTime value={entry.createdAt} className="text-muted-foreground" />
                  <span className="text-muted-foreground">
                    · {VERIFICATION_OUTCOME_LABELS[entry.outcome]}
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-foreground">
                  {entry.note || 'The note is withheld until the article is revealed.'}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {comments && comments.length > 0 && (
        <ul className="space-y-3">
          {comments.map((entry) => (
            <li key={entry.id} className="border-l-2 border-border pl-3">
              <div className="mb-1 flex items-baseline gap-2 text-xs">
                <strong className="text-foreground">{entry.authorName}</strong>
                <RelativeTime value={entry.createdAt} className="text-muted-foreground" />
                {canDeleteComment(user?.role, user?.id, entry.userId) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-5 px-1.5 text-xs text-muted-foreground hover:text-destructive"
                    disabled={removeComment.isPending}
                    onClick={() => removeComment.mutate(entry.id)}
                  >
                    Delete
                  </Button>
                )}
              </div>
              {entry.contentRestricted ? (
                <p className="text-sm text-muted-foreground italic">
                  The comment is withheld until the article is revealed.
                </p>
              ) : (
                <Markdown content={entry.bodyMd} />
              )}
            </li>
          ))}
        </ul>
      )}

      {asking === null && comments && comments.length === 0 && (
        <p className="text-sm text-muted-foreground italic">No comments yet.</p>
      )}

      {/*
       * A thread that is longer than the page.
       *
       * The thread is read a page at a time, and the page holds the most
       * recent comments, so a reader who is shown a thread that has been
       * cut short is told that it has been. The count is what makes the
       * omission visible rather than silent.
       */}
      {commentTotal !== undefined && commentTotal > (comments?.length ?? 0) && (
        <p className="mt-2 text-xs text-muted-foreground">
          Showing the {comments?.length} most recent of {commentTotal} comments.
        </p>
      )}

      {/*
       * The note box.
       *
       * It is here rather than under the buttons because this is the one
       * box on the page, and a second one would be two boxes asking the
       * same question. The permission is the pending verdict itself: a
       * reader who cannot verify can never get here.
       */}
      {asking && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (comment.trim()) record.mutate();
          }}
        >
          <Textarea
            ref={textarea}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder={`What happened? This is required to record “${asking}”`}
            rows={3}
            aria-label="What happened"
            className="text-sm"
          />
          <Button type="submit" size="sm" disabled={!comment.trim() || record.isPending}>
            Record &ldquo;{asking}&rdquo;
          </Button>
        </form>
      )}

      {canComment && !asking && (
        <form
          className="mt-4 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (comment.trim()) addComment.mutate();
          }}
        >
          <Textarea
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder="Add a note: did the fix apply cleanly? Did you hit a variation?"
            rows={3}
            className="text-sm"
          />
          <Button type="submit" size="sm" disabled={!comment.trim() || addComment.isPending}>
            Comment
          </Button>
        </form>
      )}

      {/**
       * A refused write says so.
       *
       * Both mutations used to fail silently: the API refused the
       * comment or the verdict, the form went back to its idle state,
       * and the reader had no way of knowing that nothing had been
       * recorded. The text they wrote was still in the box, which made
       * it look as though it had been posted.
       */}
      {(addComment.isError || record.isError) && (
        <p className="mt-2 text-xs text-destructive">
          {errorMessage(addComment.error ?? record.error)}
        </p>
      )}

      {/**
       * A refused delete says so too.
       *
       * The comment is still on the thread, and a reader who was refused
       * has to be told why rather than left wondering whether the button
       * did anything.
       */}
      {removeComment.isError && (
        <p className="mt-2 text-xs text-destructive">{errorMessage(removeComment.error)}</p>
      )}
    </Section>
  );
}
