import { useCallback, useEffect, useMemo, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Building2, Folder, Layers } from 'lucide-react';
import { type ArticleSummary, type BrowseClient, type BrowseGroup } from '@iqz-kb/shared';
import type { BrowseGroupFilter } from '../lib/api/browse';
import { useBrowseArticles, useBrowseTree } from '../lib/queries/use-browse';
import { ArticleCard } from '../components/ArticleCard';
import { Spinner } from '../components/ui/spinner';
import { GroupHeader } from '../components/ui/group-header';
import { plural } from '../lib/format';
import { cn } from '../lib/cn';

/**
 * How many articles a group is asked for at a time.
 *
 * A group is read in pages, not all at once: a project with ten
 * thousand articles in it should not turn into ten thousand rows in one
 * answer, and asking for all of them at once would put every page of it
 * on the server at the same moment. One page at a time, and the next one
 * asked for when the reader is near the end of what they have read.
 *
 * Fifty is the API's own default page size.
 */
const PAGE_SIZE = 50;

/**
 * The estimated heights of the things on the page.
 *
 * The estimates are what the scrollbar is drawn from before the rows have
 * been measured, so they are taken from the counts the browse tree
 * carries rather than guessed.
 */
const CLIENT_HEADER_HEIGHT = 48;
const PROJECT_HEADER_HEIGHT = 30;
const ARTICLE_HEIGHT = 96;

/** What a group has fetched so far. */
interface LoadedGroup {
  /**
   * The pages of the group that have arrived, in order.
   *
   * A page that has not arrived is a hole. The pages are kept by the
   * place they belong rather than appended as they land, so a page that
   * arrives late does not put the group's articles out of order.
   */
  pages: Array<ArticleSummary[] | undefined>;
}

/** The header of a project, nested under a client. */
function ProjectHeader({ name, count }: { name: string; count: number }) {
  return (
    <div className="flex items-center gap-2 border-b border-border bg-surface py-1.5 pr-4 pl-9">
      <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="text-2xs font-semibold tracking-[0.07em] text-muted-foreground uppercase">
        {name}
      </span>
      <span className="tabular text-2xs text-muted-foreground">{count}</span>
    </div>
  );
}

/**
 * A row of the browse view.
 *
 * The tree is flattened into rows (a client, a project, an article, the
 * end of a group) because that is what a windowed list needs: rows
 * whose heights do not change. A client card, whose articles arrive as
 * the reader scrolls, is a row that grows, and a virtualiser that
 * assumes fixed rows puts the next card on top of it.
 *
 * `last` marks the final row of a client, which is where the card's
 * bottom edge goes.
 */
type BrowseRow =
  | { kind: 'client'; key: string; client: BrowseClient; last: boolean }
  | { kind: 'cross'; key: string; count: number; last: boolean }
  | {
      kind: 'group';
      key: string;
      groupKey: string;
      group: BrowseGroup;
      filter: BrowseGroupFilter;
      total: number;
      last: boolean;
    }
  | { kind: 'article'; key: string; groupKey: string; article: ArticleSummary; last: boolean }
  | {
      kind: 'more';
      key: string;
      groupKey: string;
      filter: BrowseGroupFilter;
      total: number;
      offset: number;
      last: boolean;
    }
  | { kind: 'pending'; key: string; groupKey: string; last: boolean };

/** The key a group's articles are held under. */
function groupKey(client: BrowseClient | null, group: BrowseGroup): string {
  return `${client?.id ?? 'cross'}:${group.projectId ?? 'wide'}`;
}

/** Which articles a group holds. */
function filterFor(client: BrowseClient | null, group: BrowseGroup): BrowseGroupFilter {
  if (!client) return {};
  if (group.projectId) return { projectId: group.projectId };
  return { clientId: client.id };
}

/**
 * Browse.
 *
 * The client → project → articles tree. It is the other way into the
 * knowledge base for a developer who knows which client the problem
 * came from, rather than what the error was.
 *
 * The shape of the base comes first and the articles follow as the reader
 * reaches them. Drawing every article of every client meant the view cost
 * the whole knowledge base to open, and the view is where somebody goes
 * to find one client's issues, not to read every article there is.
 *
 * The rows are windowed (`@tanstack/react-virtual`), so the document
 * holds the rows on the screen rather than every row there is: the same
 * reason a long list is windowed anywhere else.
 */
export function BrowsePage() {
  const tree = useBrowseTree();

  /**
   * The articles that have been loaded, and how many each group holds.
   *
   * The page keeps them because the rows are built here: a group is
   * fetched by the row that stands for it, and what it fetched becomes
   * rows of its own.
   */
  const [loaded, setLoaded] = useState<Record<string, LoadedGroup>>({});

  /**
   * A page of a group's articles has arrived.
   *
   * The page is put where it belongs rather than appended, because a
   * group is read a page at a time and the page that answers a request
   * that was already in the cache must not be counted twice.
   *
   * A page that is already in is not put in twice. The row that fetches
   * it is mounted and unmounted as the reader scrolls, and an unmounted
   * row's answer comes back from the cache when it is mounted again.
   */
  const onPage = useCallback((key: string, page: ArticleSummary[], offset: number) => {
    setLoaded((current) => {
      const existing = current[key];
      const pages = existing?.pages ?? [];

      const index = Math.floor(offset / PAGE_SIZE);
      if (pages[index]) return current;

      const next = pages.slice();
      next[index] = page;

      return { ...current, [key]: { pages: next } };
    });
  }, []);

  /**
   * The scroll container and where the list starts inside it.
   *
   * The layout scrolls its main element rather than the window, so that
   * is what the virtualiser watches. Where there is no main (the page on
   * its own) the document scrolls, and that is what it watches instead.
   *
   * The list is *held* in state rather than in a ref, because the page
   * draws a spinner until the tree arrives and the list is not in the
   * document until it does. A ref read from a mount-only effect found
   * nothing there, bailed out, and was never asked again, so the virtualiser
   * was left with no scroll container at all. It still drew a window of
   * rows, but the window never moved: the page was a page of the first
   * rows followed by thousands of pixels of nothing.
   */
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  useEffect(() => {
    if (!container) return;

    const scroller =
      container.closest('main') ?? (document.scrollingElement as HTMLElement | null);
    if (!scroller) return;

    const measure = () => {
      setScrollMargin(
        container.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop,
      );
    };

    measure();
    setScrollElement(scroller);

    /**
     * The offset is re-measured whenever anything around the list moves.
     *
     * The list does not start at the top of the scroller (there is a
     * heading above it) and the heading is a different height once the
     * tree is in and once the window is resized, so a measurement taken
     * once goes stale and the rows land in the wrong place.
     *
     * Where the browser has no `ResizeObserver` (a test, an old browser)
     * the offset is measured once and on every resize, which is what the
     * observer would have told us anyway.
     */
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(container);
    observer?.observe(scroller);
    if (container.parentElement) observer?.observe(container.parentElement);
    window.addEventListener('resize', measure);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [container]);

  const clients = tree.data?.clients ?? [];
  const crossClient = tree.data?.crossClient.articleCount ?? 0;

  /**
   * The rows.
   *
   * Built from the tree and what has been loaded, so a group grows its
   * own rows as its articles arrive. The last row of each client is
   * marked, because that is where the card's bottom edge goes.
   */
  const rows = useMemo<BrowseRow[]>(() => {
    const list: BrowseRow[] = [];

    const appendGroup = (
      client: BrowseClient | null,
      group: BrowseGroup,
      rows: BrowseRow[],
    ) => {
      const key = groupKey(client, group);
      const filter = filterFor(client, group);
      const total = group.articleCount;
      const pages = loaded[key]?.pages ?? [];
      const articles = pages.flatMap((page) => page ?? []);

      rows.push({
        kind: 'group',
        key: `group:${key}`,
        groupKey: key,
        group,
        filter,
        total,
        last: false,
      });

      for (const article of articles) {
        rows.push({
          kind: 'article',
          key: `article:${key}:${article.id}`,
          groupKey: key,
          article,
          last: false,
        });
      }

      /**
       * The end of a group.
       *
       * Only for the groups that have more to come. It is there once the
       * group's first page has arrived: while the page is still in
       * flight the group holds nothing it has fetched, and a row asking
       * for more would sit at the top of the group where the reader can
       * see it. It would ask, and the group's first page would be fetched
       * twice over.
       */
      if (pages[0] && articles.length < total) {
        rows.push({
          kind: 'more',
          key: `more:${key}`,
          groupKey: key,
          filter,
          total,
          offset: articles.length,
          last: false,
        });
      }

      /**
       * The space the rest of the group will take.
       *
       * The tree says how many articles the group holds, so the rows
       * under its header are known before a single article has been
       * fetched, and the space is kept for them while they are on their
       * way.
       *
       * This is what makes the page load the way it should. Without it
       * the tree is nothing but headers while the articles are in
       * flight, so it is a page tall, so every group is on the screen
       * at once, so every group is fetched at once: the whole knowledge
       * base, on opening the page, before the reader has scrolled to any
       * of it. The space keeps the tree the size it is going to be, so
       * the window covers the group the reader is at and no other.
       */
      for (let index = articles.length; index < total; index++) {
        rows.push({
          kind: 'pending',
          key: `pending:${key}:${index}`,
          groupKey: key,
          last: false,
        });
      }
    };

    /**
     * A client, and the rows under it.
     *
     * The rows are gathered first and the last one marked afterwards,
     * because the card's bottom edge belongs to whichever row happens to
     * end it: the last article, or the end of the last group.
     */
    const appendClient = (client: BrowseClient | null, cross: number) => {
      if (client) {
        list.push({ kind: 'client', key: `client:${client.id}`, client, last: false });
      } else {
        list.push({ kind: 'cross', key: 'cross-client', count: cross, last: false });
      }

      if (client) {
        client.groups.forEach((group) => appendGroup(client, group, list));
      } else {
        appendGroup(
          null,
          { projectId: null, name: 'Cross-client knowledge', articleCount: cross },
          list,
        );
      }

      const last = list[list.length - 1];
      if (last) last.last = true;
    };

    for (const client of clients) {
      appendClient(client, 0);
    }

    if (crossClient > 0) {
      appendClient(null, crossClient);
    }

    return list;
  }, [clients, crossClient, loaded]);

  /**
   * A row's identity, for the virtualiser.
   *
   * The virtualiser remembers how tall each row is, and it remembers it
   * by key. The default key is the row's position, but the rows move when
   * a group's articles arrive (a row that was third becomes fourth), so
   * a position is not an identity, and the heights end up attached to the
   * wrong rows. The key is the row's own.
   */
  const getItemKey = useCallback(
    (index: number) => rows[index]?.key ?? index,
    [rows],
  );

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollElement,
    getItemKey,
    estimateSize: (index) => {
      const row = rows[index];
      if (!row) return ARTICLE_HEIGHT;

      if (row.kind === 'client' || row.kind === 'cross') return CLIENT_HEADER_HEIGHT;
      if (row.kind === 'group') return PROJECT_HEADER_HEIGHT;

      return ARTICLE_HEIGHT;
    },
    overscan: 6,
    scrollMargin,
    /**
     * The size of the scroll container before it has been measured.
     *
     * The virtualiser draws the first rows from this, so the page is not
     * empty for the frame between the first render and the measurement.
     */
    initialRect: { width: 1024, height: 768 },
  });

  if (tree.isLoading) {
    return <Spinner className="mx-auto my-16" />;
  }

  return (
    <div>
      <header className="mb-5">
        <h1 className="mb-1 text-xl font-semibold tracking-tight text-foreground">Browse</h1>
        <p className="text-xs text-muted-foreground">
          Client → project → the issues recorded against each.
        </p>
      </header>

      <div
        ref={setContainer}
        style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}
      >
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index];
          if (!row) return null;

          return (
            <div
              key={row.key}
              data-index={item.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
              }}
            >
              <BrowseRowView row={row} onPage={onPage} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * One row of the browse view.
 *
 * The card's edges are drawn by the rows that make it up: the client
 * header carries the top, and the last row under it carries the bottom.
 */
function BrowseRowView({
  row,
  onPage,
}: {
  row: BrowseRow;
  onPage: (key: string, page: ArticleSummary[], offset: number) => void;
}) {
  if (row.kind === 'client') {
    return (
      <div
        className={cn(
          'rounded-t-lg border-x border-t border-border bg-card',
          row.last && 'rounded-b-lg border-b',
        )}
      >
        <GroupHeader
          icon={Building2}
          title={row.client.name}
          description={row.client.description}
          count={plural(row.client.articleCount, 'article')}
        />
      </div>
    );
  }

  if (row.kind === 'cross') {
    return (
      <div
        className={cn(
          'rounded-t-lg border-x border-t border-border bg-card',
          row.last && 'rounded-b-lg border-b',
        )}
      >
        <GroupHeader
          icon={Layers}
          title="Cross-client knowledge"
          description="Not tied to one client: reusable anywhere."
          count={plural(row.count, 'article')}
        />
      </div>
    );
  }

  if (row.kind === 'group') {
    return (
      <div className="border-x border-border bg-card">
        <BrowseGroupLoader
          groupKey={row.groupKey}
          filter={row.filter}
          total={row.total}
          onPage={onPage}
        />
        <ProjectHeader name={row.group.name} count={row.group.articleCount} />
      </div>
    );
  }

  if (row.kind === 'article') {
    return (
      <div className={cn('border-x border-b border-border bg-card', row.last && 'rounded-b-lg')}>
        <ArticleCard article={row.article} className="pl-10" />
      </div>
    );
  }

  if (row.kind === 'more') {
    return (
      <div className={cn('border-x border-b border-border bg-card', row.last && 'rounded-b-lg')}>
        <BrowseMoreRow
          groupKey={row.groupKey}
          filter={row.filter}
          total={row.total}
          offset={row.offset}
          onPage={onPage}
        />
      </div>
    );
  }

  /**
   * The space an article will take.
   *
   * Empty, and the height of an article, so that the tree is the size it
   * is going to be while the articles are on their way. The reader sees
   * the space rather than a line of text standing in for an article that
   * has not arrived.
   */
  return <div style={{ height: ARTICLE_HEIGHT }} />;
}

/**
 * The row that stands for a group, and fetches its first page.
 *
 * The group is fetched when the row is drawn, which is when the reader
 * has reached it, so nothing is fetched that nobody has scrolled to.
 *
 * It asks for a page of the group rather than the whole of it. A group
 * of thirty-six articles arrives whole in one answer, which is what the
 * reader sees under the header that says there are thirty-six; a group
 * of ten thousand arrives a page at a time, as the reader reaches the
 * end of what they have read.
 */
function BrowseGroupLoader({
  groupKey,
  filter,
  total,
  onPage,
}: {
  groupKey: string;
  filter: BrowseGroupFilter;
  total: number;
  onPage: (key: string, page: ArticleSummary[], offset: number) => void;
}) {
  const limit = Math.min(PAGE_SIZE, total);
  const { data } = useBrowseArticles(filter, limit, 0);

  useEffect(() => {
    if (!data) return;
    onPage(groupKey, data, 0);
  }, [groupKey, data, onPage]);

  return null;
}

/**
 * The end of a group that has more to come.
 *
 * It asks for the next page as soon as it is drawn, which is just
 * before the reader reaches it, so the rest of the group is there by
 * the time they get to it. It used to ask when the reader reached it,
 * and a reader who scrolled past the end of a group before its next page
 * arrived left the group short of the articles it said it held.
 *
 * It says nothing while it waits. A row of the word "Loading…" in the
 * middle of a list of articles reads as an article that has failed to
 * load, and it sits there for as long as the request takes. There is a
 * spinner while the request is actually in flight and nothing at all
 * otherwise, so the row is a trigger rather than a line of text.
 */
function BrowseMoreRow({
  groupKey,
  filter,
  total,
  offset,
  onPage,
}: {
  groupKey: string;
  filter: BrowseGroupFilter;
  total: number;
  offset: number;
  onPage: (key: string, page: ArticleSummary[], offset: number) => void;
}) {
  const limit = Math.min(PAGE_SIZE, total - offset);
  const { data, isFetching } = useBrowseArticles(filter, limit, offset);

  useEffect(() => {
    if (!data) return;
    onPage(groupKey, data, offset);
  }, [groupKey, data, offset, onPage]);

  return (
    <div className="flex items-center justify-center py-3">
      {isFetching && <Spinner className="h-4 w-4" />}
    </div>
  );
}
