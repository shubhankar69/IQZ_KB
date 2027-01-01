import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { canContribute, roleAtLeast } from '../shared';
import { useSession } from '../lib/auth';
import { api } from '../lib/api';
import { queryKeys } from '../lib/query-keys';
import { Button } from '../components/ui/button';
import { Spinner } from '../components/ui/spinner';
import { RelativeTime } from '../components/ui/relative-time';
import { plural } from '../lib/format';

/**
 * Unmet demand.
 *
 * The searches that returned nothing. This is the work queue: write these
 * up and the gap closes for everyone.
 */
export function UnmetDemandPage() {
  const { user } = useSession();
  const demand = useQuery({
    queryKey: queryKeys.unmetDemand(),
    queryFn: () => api.unmetDemand(),
  });
  const recent = useQuery({
    queryKey: queryKeys.mySearches(),
    queryFn: () => api.mySearches(),
  });

  /**
   * Whether this reader may write the article up.
   *
   * The button opens the editor, and the API refuses a save from a role
   * that cannot contribute. A reader is shown the gap and nothing to do
   * about it.
   */
  const canWrite = canContribute(user?.role);

  /**
   * Whose searches the list holds.
   *
   * An administrator sees everybody's failing searches, because the gap
   * in the knowledge base is the same for all of them. Everybody else
   * sees their own, so the list is not the whole gap but the part of it
   * they ran into.
   */
  const isAdmin = roleAtLeast(user?.role ?? 'viewer', 'admin');

  return (
    <div>
      <header className="mb-5">
        <h1 className="mb-1 text-xl font-semibold tracking-tight text-foreground">Unmet demand</h1>
        <p className="max-w-2xl text-xs text-muted-foreground">
          {isAdmin
            ? 'Searches that returned nothing. This is the work queue: write these up and the gap closes for everyone.'
            : 'Your searches that returned nothing. There is no article for them yet.'}
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="overflow-hidden rounded-card border border-border bg-card">
          <div className="border-b border-border px-4 py-2.5">
            <h2 className="micro-label">Searched but not found</h2>
          </div>

          {demand.isLoading && <Spinner className="my-4" />}
          {demand.data && demand.data.length === 0 && (
            <p className="px-4 py-3 text-xs text-muted-foreground italic">
              No unmet searches recorded yet.
            </p>
          )}

          <ul className="divide-y divide-border">
            {demand.data?.map((entry) => (
              <li key={entry.normalizedQuery} className="px-4 py-3">
                <div className="font-mono text-xs text-foreground">{entry.normalizedQuery}</div>
                <div className="tabular mt-0.5 text-2xs text-muted-foreground">
                  {plural(entry.searchCount, 'search', 'searches')} ·{' '}
                  <RelativeTime value={entry.lastSearchedAt} prefix="last " />
                </div>
                {entry.exampleRawQueries.length > 1 && (
                  <details className="mt-1.5 text-2xs text-muted-foreground">
                    <summary className="cursor-pointer">Other phrasings</summary>
                    <ul className="mt-1 list-disc pl-5">
                      {entry.exampleRawQueries.map((query) => (
                        <li key={query}>{query}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {canWrite && (
                  <Link to={`/new?q=${encodeURIComponent(entry.normalizedQuery)}`}>
                    <Button variant="outline" size="sm" className="mt-2">
                      Write this up
                    </Button>
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="overflow-hidden rounded-card border border-border bg-card">
          <div className="border-b border-border px-4 py-2.5">
            <h2 className="micro-label">Your recent searches</h2>
          </div>

          {recent.data && recent.data.length === 0 && (
            <p className="px-4 py-3 text-xs text-muted-foreground italic">No searches yet.</p>
          )}

          <ul className="divide-y divide-border">
            {recent.data?.map((entry) => (
              <li key={entry.id} className="px-4 py-3">
                <div className="font-mono text-xs text-foreground">{entry.rawQuery}</div>
                <div className="tabular text-2xs text-muted-foreground">
                  {plural(entry.resultCount, 'result')} ·{' '}
                  <RelativeTime value={entry.createdAt} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
