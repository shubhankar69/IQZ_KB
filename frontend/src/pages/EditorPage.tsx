import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { canContribute } from '../shared';
import { useSession } from '../lib/auth';
import { useArticle, useRevisions } from '../lib/queries/use-article';
import { useClients, useProjects, useTags } from '../lib/queries/use-taxonomy';
import { EmptyState, NotFoundPanel } from '../components/EmptyState';
import { errorMessage } from '../lib/errors';
import { RestrictedNotice } from '../components/RestrictedNotice';
import { Button } from '../components/ui/button';
import { Spinner } from '../components/ui/spinner';
import { ArticleEditor } from '../components/editor/ArticleEditor';
import { formatDate } from '../lib/format';

/**
 * The editor.
 *
 * It serves two purposes: writing a new article (`/new`) and revising an
 * existing one (`/articles/:slug/edit`). The backend treats them
 * differently (creating snapshots the initial version and marks the article
 * a draft, while updating snapshots the new state, writes an audit entry,
 * and leaves the article's status alone), so the two paths share the form
 * but not the submit.
 *
 * The page loads the article and shows the header; the form itself lives
 * in `ArticleEditor`, which is keyed on the article so that it starts
 * from the right values rather than having them copied in afterwards.
 *
 * It is the form and nothing else. A draft is something to resume rather
 * than something to start, so the drafts have a page of their own, reached
 * from the navigation.
 */
export function EditorPage() {
  const [params] = useSearchParams();
  const { slug } = useParams<{ slug?: string }>();
  const { user } = useSession();

  const isEdit = Boolean(slug);
  const [revealed, setRevealed] = useState(false);

  const existing = useArticle(slug ?? '', revealed);
  const revisions = useRevisions(slug ?? '', isEdit);
  const clients = useClients();
  const projects = useProjects();
  const taxonomy = useTags();

  // The article has to be loaded before the form can be filled in.
  if (isEdit && existing.isLoading) {
    return <Spinner className="mx-auto my-16" />;
  }

  /**
   * A failure to load is not a missing article.
   *
   * The two used to be the same screen: a timeout and an article that is
   * genuinely not there both produced "Article not found", which says the
   * article may have been archived. A timeout says nothing of the sort.
   */
  if (isEdit && existing.isError) {
    return (
      <EmptyState
        title="The article could not be loaded"
        description={errorMessage(existing.error)}
        action={
          <Link to="/search">
            <Button>Back to search</Button>
          </Link>
        }
      />
    );
  }

  if (isEdit && !existing.data) {
    return <NotFoundPanel />;
  }

  const restricted = Boolean(existing.data?.contentRestricted);

  /**
   * Whether this is a draft being revised.
   *
   * A draft can be published from here, so the words on the page are not
   * the same as they are for a published article: saving one keeps it a
   * draft, and publishing it is the other button.
   */
  const isDraftEdit = isEdit && existing.data?.status === 'draft';

  return (
    <div className="mx-auto max-w-4xl">
      <header className="mb-5">
        {isEdit && existing.data && (
          <nav className="mb-2 flex items-center gap-1.5 text-2xs text-muted-foreground">
            <Link to="/" className="hover:text-foreground">
              Knowledge base
            </Link>
            <span aria-hidden="true">/</span>
            <Link to={`/articles/${existing.data.slug}`} className="hover:text-foreground">
              {existing.data.title}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-foreground">Edit</span>
          </nav>
        )}

        <h1 className="mb-1 text-xl font-semibold tracking-tight text-foreground">
          {isEdit ? 'Edit article' : 'Write an article'}
        </h1>
        <p className="max-w-2xl text-xs text-muted-foreground">
          {isEdit
            ? isDraftEdit
              ? 'Revise the draft in place. Saving keeps it a draft, and publishing puts it in search results.'
              : 'Revise the article in place. The status is left as it is, and each save snapshots a new version.'
            : 'Structure it as symptom → cause → fix. That structure is what makes it findable by the next developer.'}
        </p>
      </header>

      {isEdit && existing.data && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-card border border-border bg-surface px-4 py-2.5 text-2xs text-muted-foreground">
          <span>
            Status <strong className="font-medium text-foreground">{existing.data.status}</strong>
          </span>
          <span>
            Revision{' '}
            <strong className="font-medium text-foreground">
              {revisions.data?.[0]?.revision ?? 1}
            </strong>
          </span>
          <span>
            Last updated{' '}
            <strong className="font-medium text-foreground">
              {formatDate(existing.data.updatedAt)}
            </strong>
          </span>
          {existing.data.publishedAt && (
            <span>
              Published{' '}
              <strong className="font-medium text-foreground">
                {formatDate(existing.data.publishedAt)}
              </strong>
            </span>
          )}
        </div>
      )}

      {restricted && (
        <RestrictedNotice actionLabel="Reveal to edit" onReveal={() => setRevealed(true)} />
      )}

      {/*
        The editor is not rendered while the article is restricted.

        Its body fields are blank until the article is revealed, and
        revealing it starts the form again from the revealed values. A
        form the author could type into and then lose in one click is
        worse than no form at all, and the save button was already
        disabled while the article was restricted, so nothing could be
        written before the reveal either way.
      */}
      {!restricted && (
        <ArticleEditor
          /*
           * The key carries the article's identity and whether it has
           * been revealed: a different article, or a revealed one, is a
           * different set of values, so the form starts again rather
           * than being patched.
           */
          key={`${existing.data?.id ?? 'new'}-${revealed}`}
          article={existing.data}
          isEdit={isEdit}
          prefillErrorSignature={params.get('q') ?? ''}
          clients={clients.data ?? []}
          projects={projects.data ?? []}
          taxonomy={taxonomy.data ?? []}
        />
      )}

      <p className="mt-3 text-2xs text-muted-foreground">
        {user && !canContribute(user.role)
          ? 'You have read-only access'
          : isEdit && !isDraftEdit
            ? 'Saving keeps the current status'
            : 'Saving keeps it as a draft; publishing puts it in search results'}
      </p>
    </div>
  );
}
