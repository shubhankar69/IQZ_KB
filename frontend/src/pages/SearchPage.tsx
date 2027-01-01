import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Filter, Keyboard, Search } from 'lucide-react';
import { filterableClassifications, type DataClassification } from '../shared';
import { api } from '../lib/api';
import { useSession } from '../lib/auth';
import { useSearch } from '../lib/queries/use-search';
import { useClients, useProjects } from '../lib/queries/use-taxonomy';
import { ArticleCard } from '../components/ArticleCard';
import { ResultActions } from '../components/ResultActions';
import { EmptyState } from '../components/EmptyState';
import { SearchFilters, type ActiveFilters } from '../components/SearchFilters';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/form';
import { Spinner } from '../components/ui/spinner';
import { cn } from '../lib/cn';
import { errorMessage } from '../lib/errors';
import { plural } from '../lib/format';
import { invalidate } from '../lib/query';
import { articleKeys } from '../lib/query-keys';
import { selectResult } from '../lib/result-cursor';
import { useSearchFocus } from '../lib/search-focus';
import { useShortcutSheet } from '../lib/shortcuts';

export function SearchPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { user } = useSession();

  const query = params.get('q') ?? '';
  const page = Number(params.get('page') ?? '1');
  const clientId = params.get('clientId') ?? undefined;
  const projectId = params.get('projectId') ?? undefined;
  const tags = useMemo(
    () => (params.get('tags') ?? '').split(',').filter(Boolean),
    [params],
  );

  /**
   * The status filter, as the rail offers it.
   *
   * The rail has two rows, "All articles" and "Outdated only", so the URL
   * says `status=outdated` or says nothing. Anything else in the URL is
   * not a state the rail can show, and is dropped rather than sent to the
   * API, which would refuse it.
   */
  const status = params.get('status') === 'outdated' ? ('outdated' as const) : undefined;

  /**
   * The classifications this reader may filter by.
   *
   * A curator may filter for `secret`, because a curator discovers every
   * secret article. Nobody else may, so the rail does not offer it to
   * them and the API refuses it if it is asked for anyway.
   */
  const classifications = filterableClassifications(user?.role);

  /**
   * The classification filter, as the rail offers it.
   *
   * The rail offers the classifications this reader may name, so the URL
   * says one of those or says nothing. Anything else is dropped rather
   * than sent to the API, which would refuse it: a link with
   * `classification=secret` in it would otherwise be an error rather
   * than the results the link was meant to show.
   */
  const classification = useMemo(() => {
    const value = params.get('classification');

    return value && classifications.includes(value as DataClassification)
      ? (value as DataClassification)
      : undefined;
  }, [params, classifications]);

  const [input, setInput] = useState(query);
  const [showFilters, setShowFilters] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const showShortcuts = useShortcutSheet((state) => state.show);

  /**
   * A request to put the cursor on the first result.
   *
   * It is a count rather than a flag because the same search can be
   * submitted twice, and the second time is a request as real as the
   * first.
   */
  const [focusRequest, setFocusRequest] = useState(0);

  /** The request the cursor has already been put on. */
  const focusedRequest = useRef(0);

  /**
   * The input follows the query in the URL.
   *
   * A search is shareable as a link, so the URL is the source of truth.
   * Typing into the box does not change it until the search is submitted.
   */
  useEffect(() => {
    setInput(query);
  }, [query]);

  /**
   * The `/` key asks for the search box.
   *
   * The key is handled on the document, so it cannot reach into this
   * page. It asks the store instead, and the store tells the page that
   * it has been asked. What is in the box is selected, so the next
   * thing the reader types replaces the query rather than being added
   * to the end of it.
   */
  const focusRequests = useSearchFocus((state) => state.requests);

  useEffect(() => {
    if (focusRequests === 0) return;

    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequests]);

  const clients = useClients();
  const projects = useProjects();

  /**
   * Whether there is something to search for.
   *
   * Text or a filter: either one is enough. A search with no text but a
   * client filter lists that client's articles, and one with only the
   * status filter lists the outdated articles, which is what the filter
   * panel does before anything has been typed.
   */
  const hasQuery = query.trim().length > 0;
  const hasFilter =
    Boolean(clientId) ||
    Boolean(projectId) ||
    Boolean(status) ||
    Boolean(classification) ||
    tags.length > 0;
  const showResults = hasQuery || hasFilter;

  const results = useSearch(
    { q: query, clientId, projectId, tags, status, classification, page },
    showResults,
  );

  const activeFilters: ActiveFilters = useMemo(
    () => ({ clientId, projectId, tags, status, classification }),
    [clientId, projectId, tags, status, classification],
  );

  function applyFilters(next: ActiveFilters) {
    const updated = new URLSearchParams(params);
    updated.delete('clientId');
    updated.delete('projectId');
    updated.delete('tags');
    updated.delete('status');
    updated.delete('classification');
    updated.delete('page');

    if (next.clientId) updated.set('clientId', next.clientId);
    if (next.projectId) updated.set('projectId', next.projectId);
    if (next.tags.length) updated.set('tags', next.tags.join(','));
    if (next.status) updated.set('status', next.status);
    if (next.classification) updated.set('classification', next.classification);

    setParams(updated);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const updated = new URLSearchParams(params);
    if (input.trim()) updated.set('q', input.trim());
    else updated.delete('q');
    updated.delete('page');
    setParams(updated);
    setFocusRequest((count) => count + 1);
  }

  function goToPage(next: number) {
    const updated = new URLSearchParams(params);
    if (next > 1) updated.set('page', String(next));
    else updated.delete('page');
    setParams(updated);
  }

  const data = results.data;
  const totalPages = data ? Math.ceil(data.total / 20) : 0;
  const activeFilterCount =
    (clientId ? 1 : 0) +
    (projectId ? 1 : 0) +
    (status ? 1 : 0) +
    (classification ? 1 : 0) +
    tags.length;

  /**
   * The results take the keyboard when a search is submitted.
   *
   * A reader who has just searched wants to move through what came
   * back, and the search box still holding the focus would swallow the
   * keys that move. So the box hands the keyboard over, and the first
   * result is under the cursor: `j` carries on from there rather than
   * starting again at the top, and Enter opens it.
   *
   * The focus waits for the results. They are on their way, and a
   * request that arrived before them would have nothing to put the
   * cursor on.
   */
  useEffect(() => {
    if (focusRequest === 0 || focusRequest === focusedRequest.current) return;
    if (!data) return;

    focusedRequest.current = focusRequest;

    const first = document.querySelector<HTMLElement>('[data-kb-result]');
    if (first) selectResult(first);
  }, [data, focusRequest]);

  return (
    <div>
      {/*
        The home page is deliberately a single input with no visible title,
        so the heading it needs is for a screen reader rather than the eye.
      */}
      <h1 className="sr-only">Search the knowledge base</h1>

      <section className="mb-5">
        <form className="flex items-stretch gap-2" onSubmit={submit}>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={inputRef}
              type="search"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Paste an error message or stack trace, or describe the problem…"
              autoFocus
              spellCheck={false}
              className="h-9 pl-8"
            />
          </div>

          <Button type="submit" size="lg">
            Search
          </Button>

          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => setShowFilters((value) => !value)}
            aria-pressed={showFilters}
            className={cn(showFilters && 'bg-muted text-foreground')}
          >
            <Filter className="h-3.5 w-3.5" />
            Filters
            {activeFilterCount > 0 && (
              <span className="tabular ml-1 rounded-chip bg-primary px-1.5 py-px text-2xs leading-4 font-semibold text-primary-foreground">
                {activeFilterCount}
              </span>
            )}
          </Button>
        </form>

        <div className="mt-2 flex items-center justify-between gap-4 text-2xs text-muted-foreground">
          <span className="flex items-center gap-2">
            <span>
              Searching for a known fix before debugging? Paste the whole stack trace, it will
              match the same error across projects.
            </span>

            {/*
              The keyboard is here as well as in the rail.

              A reader who has come to type an error message is not going
              to find a key in the navigation, and the shortcut sheet is
              the only place that says what the keys do. The rail is
              hidden on a narrow screen, so this is the way to it there.
            */}
            <button
              type="button"
              onClick={showShortcuts}
              title="Keyboard shortcuts (?)"
              className="inline-flex shrink-0 items-center gap-1 rounded-chip px-1.5 py-0.5 text-2xs text-muted-foreground transition-colors duration-100 hover:bg-muted hover:text-foreground"
            >
              <Keyboard className="h-3 w-3" />
              Shortcuts
            </button>
          </span>
          {data && (
            <span className="tabular shrink-0 whitespace-nowrap">
              {plural(data.total, 'result')} · {data.tookMs}ms
            </span>
          )}
        </div>
      </section>

      {/*
        The layout is always the same: a filter rail beside the results.
        The rail is there whenever it has been opened, whether or not
        anything has been searched: a filter is a way of narrowing the
        knowledge base, and that does not require a search first.
      */}
      <div className={cn('grid gap-5', showFilters && 'grid-cols-[224px_minmax(0,1fr)]')}>
        {showFilters && (
          <SearchFilters
            facets={data?.facets}
            clients={clients.data ?? []}
            projects={projects.data ?? []}
            classifications={classifications}
            active={activeFilters}
            onChange={applyFilters}
          />
        )}

        <section className="flex min-w-0 flex-col gap-3">
          {!showResults && (
            <div className="rounded-card border border-border bg-card">
              <div className="border-b border-border px-4 py-2.5">
                <h2 className="micro-label">Start with what you know</h2>
              </div>
              <ul className="divide-y divide-border">
                {(clients.data ?? []).map((client) => (
                  <li key={client.id}>
                    <button
                      type="button"
                      onClick={() =>
                        applyFilters({ clientId: client.id, projectId: undefined, tags: [] })
                      }
                      className="flex w-full items-center gap-4 px-4 py-2.5 text-left transition-colors duration-100 hover:bg-muted/50"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-[0.8125rem] font-medium text-foreground">
                          {client.name}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {client.description || 'No description'}
                        </span>
                      </span>
                      {client.projectCount !== undefined && (
                        <span className="tabular shrink-0 text-2xs text-muted-foreground">
                          {plural(client.projectCount, 'project')}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {results.isLoading && <Spinner className="mx-auto my-8" />}

          {/*
            A search that was refused.

            The API limits how often one person may search, and when the
            limit is reached it says so and says when to come back. The
            page says it too, because a search that produced no results
            and a search that was not run look the same otherwise, and
            "nothing found" is a very different thing from "wait a
            moment".
          */}
          {results.isError && (
            <EmptyState
              title="The search could not be run"
              description={errorMessage(results.error)}
            />
          )}

          {data && data.kind === 'stack_trace' && (
            <div className="rounded-card border border-primary/30 bg-primary/5 px-4 py-2.5 text-xs text-foreground">
              <span className="font-semibold">Stack trace detected</span>
              {data.detectedException && `: ${data.detectedException}`}. Showing exact matches
              first.
            </div>
          )}

          {data && data.results.length === 0 && (
            <EmptyState
              title="No match yet"
              description="Nothing in the knowledge base covers this. If you solve it, write it up: the next developer will find it in seconds."
              action={
                <Link to={`/new?q=${encodeURIComponent(query)}`}>
                  <Button>Create an article</Button>
                </Link>
              }
            />
          )}

          {data && data.results.length > 0 && (
            <div className="overflow-hidden rounded-card border border-border bg-card">
              <div className="divide-y divide-border">
                {data.results.map((article) => (
                  <ArticleCard
                    key={article.id}
                    article={article}
                    actions={<ResultActions article={article} />}
                    onOpen={() => {
                      void api.recordClick(article.id).catch(() => undefined);
                      invalidate(queryClient, articleKeys.lists());
                    }}
                  />
                ))}
              </div>
            </div>
          )}

          {data && totalPages > 1 && (
            <nav className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
              <span className="tabular">
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => goToPage(page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => goToPage(page + 1)}
                >
                  Next
                </Button>
              </div>
            </nav>
          )}
        </section>
      </div>
    </div>
  );
}
