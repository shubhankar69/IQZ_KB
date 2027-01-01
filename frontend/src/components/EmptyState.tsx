import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from './ui/button';

/**
 * The states that have nothing to show.
 *
 * "Not found", "nothing yet", "no results": each of these was written
 * out again at every site, and each copy said something slightly
 * different. They are the same idea, so they are the same component.
 */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-md rounded-card border border-border bg-card px-6 py-10 text-center">
      <h3 className="mb-1.5 text-sm font-semibold text-foreground">{title}</h3>
      {description && (
        <p className="mb-5 text-xs text-muted-foreground">{description}</p>
      )}
      {action}
    </div>
  );
}

/**
 * An article that could not be found.
 *
 * The same message on the article page and in the editor: an article that
 * is missing, archived, or belongs to a client the reader cannot see are
 * the same situation from where the reader is standing.
 */
export function NotFoundPanel() {
  return (
    <EmptyState
      title="Article not found"
      description="It may have been archived, or it may belong to a client you cannot access."
      action={
        <Link to="/search">
          <Button>Back to search</Button>
        </Link>
      }
    />
  );
}
