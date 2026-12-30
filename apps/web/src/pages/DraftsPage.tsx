import { Link } from 'react-router-dom';
import { FileText } from 'lucide-react';
import { canContribute, type ArticleSummary } from '@iqz-kb/shared';
import { useSession } from '../lib/auth';
import { useAllArticles } from '../lib/queries/use-article';
import { EmptyState } from '../components/EmptyState';
import { DraftRow } from '../components/article/DraftRow';
import { Button } from '../components/ui/button';
import { GroupHeader } from '../components/ui/group-header';
import { Spinner } from '../components/ui/spinner';
import { plural } from '../lib/format';

/**
 * The drafts.
 *
 * A draft is not in the search index until it is published, so it needs a
 * home of its own or it looks lost. It has one here: a page of its own,
 * reached from the navigation, because a draft is something to resume and
 * resuming is a different task from starting something new.
 *
 * They used to sit under the editor's form, which made the writing page
 * two things at once and put the drafts below the fold of a long form,
 * and before that at the top of the browse view, which is the wrong place
 * twice over: a draft is not part of the published knowledge base, and
 * the browse view is for finding what has already been written.
 */
export function DraftsPage() {
  const { user } = useSession();
  const drafts = useAllArticles(['draft']);

  const rows = drafts.data ?? [];

  /**
   * Whether the author is named on a row.
   *
   * Named when the draft is somebody else's, because then the name is
   * the only thing that says whose work is waiting to be published. Not
   * named when it is yours: the row would be saying your own name back
   * to you.
   *
   * An administrator sees everybody's drafts, so every row they see is
   * somebody else's and every row is named. A developer sees only their
   * own, so nothing is named. An editor sees everybody's, like the
   * administrator, and the rows are named for the same reason.
   */
  const showAuthor = (draft: ArticleSummary) =>
    Boolean(user?.id) && draft.authorId !== user?.id;

  return (
    <div className="mx-auto max-w-4xl">
      <header className="mb-5">
        <h1 className="mb-1 text-xl font-semibold tracking-tight text-foreground">Drafts</h1>
        <p className="max-w-2xl text-xs text-muted-foreground">
          Open one to keep writing, or publish it from here. Publishing is what puts it in search
          results.
        </p>
      </header>

      {drafts.isLoading && <Spinner className="mx-auto my-16" />}

      {!drafts.isLoading && rows.length === 0 && (
        <EmptyState
          title="No drafts"
          description={
            canContribute(user?.role)
              ? 'A new article is saved as a draft until you publish it.'
              : 'You have read-only access, so there is nothing here for you to write.'
          }
          action={
            canContribute(user?.role) && (
              <Link to="/new">
                <Button>Write an article</Button>
              </Link>
            )
          }
        />
      )}

      {rows.length > 0 && (
        <section className="overflow-hidden rounded-card border border-warning/40">
          <GroupHeader
            icon={FileText}
            title="Not published yet"
            description="Not in search results until published."
            count={plural(rows.length, 'draft')}
            tone="warning"
          />
          <div className="divide-y divide-border bg-card">
            {rows.map((draft) => (
              <DraftRow key={draft.id} draft={draft} showAuthor={showAuthor(draft)} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
