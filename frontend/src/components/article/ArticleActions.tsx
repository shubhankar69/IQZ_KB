import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, History, Pencil, RotateCcw, Send, Trash2 } from 'lucide-react';
import type { Article } from '../../shared';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { articleKeys, queryKeys } from '../../lib/query-keys';
import { invalidate } from '../../lib/query';
import { ARTICLE_ACTIONS, type ArticleAction } from '../../lib/lookups';
import { Button, type ButtonProps } from '../ui/button';
import { CardShell } from '../ui/section';
import { ConfirmPanel } from '../ConfirmPanel';
import { cn } from '../../lib/cn';

/**
 * The article's lifecycle actions.
 *
 * The permissions here mirror the API's: an author may revise their own
 * article, and an editor or admin may revise anyone's. Hiding a button
 * the API would reject is a convenience, not the enforcement: the API
 * checks again on every call.
 *
 * Which actions are offered for which status is a table in `lookups.ts`,
 * not a chain of conditions here.
 */

/**
 * The look of one action.
 *
 * A row, not a button. The panel is a list of things that can be done to
 * an article, and it sits in a column of hairline-divided lists, so it
 * is built out of rows too. The buttons it used to be read as form
 * fields stacked above two bare links: three treatments for four
 * actions, and nothing that said they belonged to one another.
 */
const ROW =
  'flex w-full items-center gap-2.5 px-3 py-2 text-xs transition-colors duration-100 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ' +
  'focus-visible:ring-offset-0';

/** The quiet treatment, for the actions that are not destructive. */
const ROW_QUIET = 'text-muted-foreground hover:bg-muted hover:text-foreground';

/** The destructive treatment, for the one action that cannot be taken back. */
const ROW_DESTRUCTIVE = 'text-destructive hover:bg-destructive/10 hover:text-destructive';

const ICON = 'h-3.5 w-3.5 shrink-0';

/**
 * One action, as a row.
 *
 * Every action gets an icon. A label without one sits at a different
 * distance from the left edge than the labels beside it, and the list
 * stops reading as a list.
 */
function ActionRow({
  icon,
  label,
  destructive,
  ...props
}: {
  icon: ReactNode;
  label: string;
  destructive?: boolean;
} & Omit<ButtonProps, 'children'>) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        ROW,
        'h-auto justify-start rounded-none font-normal ring-offset-0',
        destructive ? ROW_DESTRUCTIVE : ROW_QUIET,
      )}
      {...props}
    >
      {icon}
      {label}
    </Button>
  );
}

export function ArticleActions({
  article,
  canEdit,
  canCurate,
  canDelete,
}: {
  article: Article;
  canEdit: boolean;
  canCurate: boolean;
  canDelete: boolean;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const available = ARTICLE_ACTIONS[article.status];

  /**
   * The pages that have to learn that the article changed.
   *
   * The keys are invalidated one at a time, through the helper, rather
   * than handed to `invalidateQueries` as a list. A list of keys is one
   * key that happens to be a list, and it matches nothing: the page
   * kept showing the article as it was until it was reloaded by hand.
   */
  const refresh = () => {
    invalidate(queryClient, articleKeys.detail(article.slug));
    invalidate(queryClient, articleKeys.lists());
  };

  const transition = useMutation({
    mutationFn: (action: ArticleAction) => {
      if (action === 'publish') return api.publishArticle(article.id);
      if (action === 'markOutdated') return api.markOutdated(article.id);
      if (action === 'markCurrent') return api.markCurrent(article.id);
      if (action === 'restore') return api.restore(article.id);
      return api.archiveArticle(article.id);
    },
    onSuccess: refresh,
  });

  const remove = useMutation({
    mutationFn: () => api.deleteArticle(article.id),
    onSuccess: () => {
      invalidate(queryClient, articleKeys.lists());
      invalidate(queryClient, [queryKeys.search({})]);
      navigate('/search');
    },
  });

  return (
    <CardShell title="Actions">
      <div className="divide-y divide-border">
        {canEdit && (
          <Link
            to={`/articles/${article.slug}/edit`}
            className={cn(ROW, ROW_QUIET)}
          >
            <Pencil className={ICON} />
            Edit article
          </Link>
        )}

        {canEdit && available.includes('publish') && (
          <ActionRow
            icon={<Send className={ICON} />}
            label="Publish"
            disabled={transition.isPending}
            onClick={() => transition.mutate('publish')}
          />
        )}

        {canCurate && available.includes('markOutdated') && (
          <ActionRow
            icon={<History className={ICON} />}
            label="Mark outdated"
            disabled={transition.isPending}
            onClick={() => transition.mutate('markOutdated')}
          />
        )}

        {canCurate && available.includes('markCurrent') && (
          <ActionRow
            icon={<RotateCcw className={ICON} />}
            label="Mark current"
            disabled={transition.isPending}
            onClick={() => transition.mutate('markCurrent')}
          />
        )}

        {canCurate && available.includes('archive') && (
          <ActionRow
            icon={<Archive className={ICON} />}
            label="Archive"
            disabled={transition.isPending}
            onClick={() => transition.mutate('archive')}
          />
        )}

        {canCurate && available.includes('restore') && (
          <ActionRow
            icon={<ArchiveRestore className={ICON} />}
            label="Restore"
            disabled={transition.isPending}
            onClick={() => transition.mutate('restore')}
          />
        )}

        {canDelete &&
          (confirmingDelete ? (
            <div className="p-2">
              <ConfirmPanel
                className="rounded-control border border-destructive/40 bg-destructive/5 p-2"
                description="This takes the article out of the knowledge base: it disappears from search and from every list, and the removal is recorded against your name. The article itself is kept, so a curator can bring it back."
                confirmLabel="Delete"
                pendingLabel="Deleting…"
                pending={remove.isPending}
                onCancel={() => setConfirmingDelete(false)}
                onConfirm={() => remove.mutate()}
              />
            </div>
          ) : (
            <ActionRow
              destructive
              icon={<Trash2 className={ICON} />}
              label="Delete article"
              disabled={remove.isPending}
              onClick={() => setConfirmingDelete(true)}
            />
          ))}

        {remove.isError && (
          <p className="px-3 py-2 text-2xs text-destructive">{errorMessage(remove.error)}</p>
        )}

        {/**
         * A refused action says so.
         *
         * The mutation used to fail silently: the API refused it, the
         * button went back to its idle state, and the article's status
         * badge still said what it had always said. A reader who marked
         * an article outdated and was refused had no way of knowing that
         * nothing had happened.
         */}
        {transition.isError && (
          <p className="px-3 py-2 text-2xs text-destructive">{errorMessage(transition.error)}</p>
        )}
      </div>
    </CardShell>
  );
}
