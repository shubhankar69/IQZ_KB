import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CLASSIFICATION_LABELS, type ArticleSummary } from '@iqz-kb/shared';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { articleKeys } from '../../lib/query-keys';
import { invalidate } from '../../lib/query';
import { useResultCursor } from '../../lib/result-cursor';
import { Button } from '../ui/button';
import { RelativeTime } from '../ui/relative-time';

/**
 * A draft with a Publish button.
 *
 * Publishing is what makes an article searchable: a draft is not in the
 * search index until it is published, which is why the drafts have a home
 * of their own: the drafts page, reached from the navigation.
 */
export function DraftRow({
  draft,
  showAuthor = false,
}: {
  draft: ArticleSummary;
  /**
   * Whether to say who wrote the draft.
   *
   * Only an administrator is shown it. The drafts are everyone's unfinished
   * work, and a contributor looking at the list is looking at their own
   * drafts and their colleagues': naming the author on every row tells
   * more about other people than the row needs to say. An administrator
   * is the one who has to know whose work is sitting there, because
   * publishing it is their call.
   */
  showAuthor?: boolean;
}) {
  const queryClient = useQueryClient();

  /**
   * Whether the keyboard cursor is on this draft.
   *
   * A draft is a row of a list like any other, so the keyboard moves
   * through it the way it moves through the search results.
   */
  const selected = useResultCursor((state) => state.selectedId === draft.id);

  const publish = useMutation({
    mutationFn: () => api.publishArticle(draft.id),
    onSuccess: () => {
      // The prefix covers every status, not just the one being published.
      invalidate(queryClient, articleKeys.lists());
    },
  });

  return (
    <div
      data-kb-result={draft.id}
      data-kb-selected={selected ? 'true' : undefined}
      className="flex items-center gap-3 py-2.5 pr-4 pl-6"
    >
      <div className="min-w-0 flex-1">
        <Link
          to={`/articles/${draft.slug}`}
          state={{ status: draft.status }}
          data-kb-result-link
          className="block truncate text-[0.8125rem] font-medium text-foreground hover:text-primary"
        >
          {draft.title}
        </Link>
        <div className="text-2xs text-muted-foreground">
          {showAuthor && draft.authorName && <>{draft.authorName} · </>}
          {CLASSIFICATION_LABELS[draft.classification]} ·{' '}
          <RelativeTime value={draft.updatedAt} prefix="updated " />
        </div>
        {/**
         * A refused publish says so.
         *
         * The mutation used to fail silently: the API refused it and the
         * draft stayed a draft with no message, so the reader concluded
         * it had been published.
         */}
        {publish.isError && (
          <p className="mt-1 text-2xs text-destructive">{errorMessage(publish.error)}</p>
        )}
      </div>
      <Button size="sm" disabled={publish.isPending} onClick={() => publish.mutate()}>
        Publish
      </Button>
    </div>
  );
}
