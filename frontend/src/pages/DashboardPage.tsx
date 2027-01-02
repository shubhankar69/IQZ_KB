import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  canContribute,
  canCurate,
  type DashboardBucket,
  type DashboardRange,
} from '../shared';
import { useSession } from '../lib/auth';
import { api } from '../lib/api';
import { queryKeys } from '../lib/query-keys';
import { CardShell } from '../components/ui/section';
import { Segmented } from '../components/ui/segmented';
import { Spinner } from '../components/ui/spinner';
import { StatTile } from '../components/charts/StatTile';
import { ChartFrame, seriesColor, type ChartSeries } from '../components/charts/ChartFrame';
import { LineChart } from '../components/charts/LineChart';
import { BarChart } from '../components/charts/BarChart';
import { RankedBarChart } from '../components/charts/RankedBarChart';
import { firstWords, formatBucketLabel, formatCompact, formatPercent } from '../lib/format';

/**
 * The dashboard.
 *
 * A page of measurements: what has been written, whether the searches
 * are landing, whether the fixes hold up, and what people read.
 *
 * The work queue is not on it. The searches that found nothing are a
 * list a person works through, and a list like that wants a page of
 * its own, which is where it is.
 *
 * The split between what a curator sees and what a reader sees is not
 * a matter of taste. A curator may see every article and a reader may
 * see only the ones their grants reach, and the API decides that. The
 * page says which of the two it is showing.
 *
 * There is a second split, and it is about the panels rather than
 * about the rows. A panel that measures the work of the people who
 * keep the base is shown to the people who keep the base: a viewer
 * may not publish, may not verify a fix and may not touch the
 * taxonomy, so a leaderboard of publishers, a tally of verdicts and a
 * work queue of articles needing attention are measurements of
 * somebody else's work and are not on a reader's dashboard. A panel
 * that measures the corpus as a whole, or the reader's own use of it,
 * is on everybody's.
 */

/**
 * The windows the page may be measured over.
 */
const RANGE_OPTIONS: Array<{ value: DashboardRange; label: string }> = [
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: '12m', label: '12 months' },
];

/**
 * The buckets a series may be cut into.
 */
const BUCKET_OPTIONS: Array<{ value: DashboardBucket; label: string }> = [
  { value: 'day', label: 'Day' },
  { value: 'month', label: 'Month' },
];

/**
 * The name of the column the buckets are in.
 *
 * The column holds days or months, and the reader has chosen which,
 * so the column says which. "Bucket" is the name of the machinery
 * rather than of what is in it, and a table read by a person is better
 * for saying "Day".
 */
function bucketColumnName(bucket: DashboardBucket): string {
  return bucket === 'month' ? 'Month' : 'Day';
}

/**
 * How a panel takes its place on the page.
 *
 * A panel is half the width of a wide screen and grows into whatever
 * is left of its row, so a row that holds a single panel holds it
 * across the whole row. Below the wide breakpoint the panels are
 * full width, one above the other, as they were.
 */
const PANEL = 'min-w-0 grow basis-full xl:basis-[calc(50%_-_0.625rem)]';

export function DashboardPage() {
  const { user } = useSession();
  const [range, setRange] = useState<DashboardRange>('30d');
  const [bucket, setBucket] = useState<DashboardBucket>('day');

  /**
   * The people who curate the knowledge base.
   *
   * They are the ones who can see the whole corpus, so the panels
   * that describe the corpus are theirs.
   */
  const isCurator = canCurate(user?.role);

  /**
   * The people who put the work in.
   *
   * A contributor may write an article, tag it, revise it and say
   * whether a fix worked. The panels that measure that work are
   * theirs, and a reader has no part in it.
   */
  const canWrite = canContribute(user?.role);

  /**
   * Whether the caller reads only.
   *
   * A viewer has no writes anywhere in the system: no articles, no
   * comments, no verdicts, no taxonomy. The panels that count the
   * work of the people who do write are not shown to them.
   */
  const readsOnly = !canWrite;

  const summary = useQuery({
    queryKey: queryKeys.dashboardSummary(range),
    queryFn: () => api.summary(range),
  });

  const series = useQuery({
    queryKey: queryKeys.dashboardTimeseries(range, bucket),
    queryFn: () => api.timeseries(range, bucket),
  });

  const readership = useQuery({
    queryKey: queryKeys.dashboardReadership(range),
    queryFn: () => api.readership(range),
  });

  /**
   * The panels that measure the contributors' work.
   *
   * They are not asked for when the caller will not see them: a
   * query the page does not show is a query the reader paid for and
   * did not get anything from.
   */
  const contributors = useQuery({
    queryKey: queryKeys.dashboardContributors(range, bucket),
    queryFn: () => api.contributors(range, bucket),
    enabled: canWrite,
  });

  const health = useQuery({
    queryKey: queryKeys.dashboardArticleHealth(),
    queryFn: () => api.articleHealth(),
    enabled: canWrite,
  });

  const coverage = useQuery({
    queryKey: queryKeys.dashboardCoverage(),
    queryFn: () => api.coverage(),
    enabled: canWrite,
  });

  /**
   * The window the numbers are over, in words.
   */
  const rangeLabel =
    range === '12m' ? 'the last 12 months' : `the last ${range.replace('d', ' days')}`;

  /**
   * Whose rows the numbers cover.
   *
   * The API answers that question and the page follows the answer
   * rather than the role: an editor curates the whole base and still
   * sees only their own searches, so a label that followed the role
   * would call one editor's own nineteen searches everybody's.
   */
  const seesEveryRow = summary.data?.scope === 'all';

  /**
   * The series the charts are drawn from.
   */
  const written: ChartSeries[] = [
    { key: 'articlesCreated', label: 'Written', color: seriesColor(0) },
    { key: 'articlesPublished', label: 'Published', color: seriesColor(1) },
  ];

  const searched: ChartSeries[] = [
    { key: 'searches', label: 'Searches', color: seriesColor(0) },
    { key: 'zeroResultSearches', label: 'Found nothing', color: seriesColor(1) },
  ];

  const read: ChartSeries[] = [{ key: 'views', label: 'Reads', color: seriesColor(0) }];

  /**
   * The points of a series.
   *
   * The search series has no value before the retention window: the
   * rows are swept, and a bucket outside the window is a bucket with
   * nothing in it rather than a bucket with a zero in it. A `null`
   * breaks the line, so the chart says where the data stops instead
   * of drawing a flat line across the months before it began.
   */
  const pointsFor = (
    keys: string[],
    coveredFrom?: string,
  ): Array<{ label: string; values: Array<number | null> }> => {
    const data = series.data;

    if (!data) return [];

    const covered = coveredFrom ? new Date(coveredFrom).getTime() : undefined;

    return data.points.map((point) => ({
      label: formatBucketLabel(point.at, data.bucket),
      values: keys.map((key) => {
        const value = point[key as keyof typeof point];

        if (typeof value !== 'number') return null;

        if (covered !== undefined && new Date(point.at).getTime() < covered) return null;

        return value;
      }),
    }));
  };

  /**
   * The search points, and the moment the search data begins.
   */
  const searchCoveredFrom = series.data?.searchWindowFrom;

  /**
   * The thinnest tags.
   *
   * The API answers with every tag, most covered first, and a gap is a
   * tag with few articles under it. The list is turned over here
   * rather than in the query, because the same list is wanted both
   * ways and a second copy of it would be a second thing to keep in
   * step.
   */
  const thinTags = [...(coverage.data ?? [])]
    .sort((a, b) => a.articleCount - b.articleCount)
    .slice(0, 12);

  return (
    <div>
      <header className="mb-5">
        <h1 className="mb-1 text-xl font-semibold tracking-tight text-foreground">Dashboard</h1>
        <p className="max-w-2xl text-xs text-muted-foreground">
          {isCurator
            ? 'How the knowledge base is doing: what is being written, whether the searches are landing, and where the gaps are.'
            : 'The knowledge base as you can see it: the articles your clients cover, and what you have been searching for.'}
        </p>
      </header>

      {/*
        The filters sit in one row above the figures they change. They
        change the window of everything below them, so they are not
        repeated on each panel.
      */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          label="The window"
          value={range}
          options={RANGE_OPTIONS}
          onChange={setRange}
        />
        <Segmented
          label="How wide one point is"
          value={bucket}
          options={BUCKET_OPTIONS}
          onChange={setBucket}
        />
      </div>

      {/* ----------------------------------------------------------------
          The numbers
         ---------------------------------------------------------------- */}
      <section className="mb-6">
        <div className="mb-3 flex items-center justify-between gap-3 border-b border-border pb-1.5">
          <h2 className="text-xs font-semibold text-foreground">
            {isCurator ? 'The knowledge base' : 'The knowledge base you can see'}
          </h2>
        </div>

        {summary.isLoading && <Spinner className="my-4" />}

        {summary.data && (
          <div
            className={`mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 ${
              readsOnly ? 'lg:grid-cols-4' : 'lg:grid-cols-5'
            }`}
          >
            <StatTile
              label={seesEveryRow ? 'Searches' : 'Your searches'}
              value={String(summary.data.period.searches)}
              hint={rangeLabel}
            />
            <StatTile
              label="Found nothing"
              value={String(summary.data.period.zeroResultSearches)}
              hint={
                summary.data.period.searches > 0
                  ? formatPercent(
                      summary.data.period.zeroResultSearches / summary.data.period.searches,
                    )
                  : 'no searches yet'
              }
            />
            <StatTile
              label={isCurator ? 'In circulation' : 'Articles you can read'}
              value={String(summary.data.articles.published)}
              hint={`${summary.data.articles.outdated} marked out of date`}
            />
            {/*
              How many of the articles carry no verdict at all.
              A verdict is something a contributor gives, so the count
              is a measure of the contributors' work and a reader has
              no part in it. The per-article rate is on the "Most read"
              panel, which a reader does get.
            */}
            {!readsOnly && (
              <StatTile
                label="Never verified"
                value={String(summary.data.articles.neverVerified)}
                tone={summary.data.articles.neverVerified > 0 ? 'warning' : 'neutral'}
                hint="of the articles in circulation"
              />
            )}
            <StatTile
              label="Reads"
              value={String(summary.data.period.views)}
              hint={rangeLabel}
            />
          </div>
        )}
      </section>

      {/*
        The trends. Every panel describes the corpus, and the corpus
        a reader can see is the one their grants reach.

        The panels are laid out in a flow rather than in a fixed grid
        of columns, because the number of them depends on the role
        and a grid leaves a hole where the odd one out stands. A
        panel takes half the width of a wide screen and grows into
        whatever is left of the row, so the last panel of an odd
        count fills the row rather than sitting beside nothing.
      */}
      <div className="flex flex-wrap gap-5">
        {/*
          The rankings come first.

          They are the two answers a reader opens the dashboard
          for: who is putting the work in, and what is being read.
          The panels below them are the trends behind those
          answers.

          Who is putting the work in is a measurement of the
          contributors, and a reader is not one, so the first of
          the two is for the people who write.
        */}
        {!readsOnly && (
          <ChartFrame
            className={PANEL}
            title="Top contributors"
            loading={contributors.isLoading}
            description={`who published the most, ${rangeLabel}`}
            table={{
              columns: ['Person', 'Published'],
              rows: (contributors.data?.people ?? []).map((entry) => [
                entry.displayName,
                entry.publishedCount,
              ]),
            }}
          >
            <RankedBarChart
              rows={(contributors.data?.people ?? []).map((entry) => ({
                id: entry.id,
                label: entry.displayName,
                value: entry.publishedCount,
                title: `${entry.displayName}: ${entry.publishedCount} published ${
                  entry.publishedCount === 1 ? 'article' : 'articles'
                }`,
              }))}
              emptyText={`Nobody published an article ${rangeLabel}.`}
            />
          </ChartFrame>
        )}

        <ChartFrame
          className={PANEL}
          title="Most read"
          loading={readership.isLoading}
          description={`what was read, ${rangeLabel}`}
          table={{
            columns: ['Article', 'Reads', 'Confirmed'],
            rows: (readership.data?.articles ?? []).map((entry) => [
              {
                text: entry.title,
                href: `/articles/${entry.slug}`,
              },
              entry.views,
              entry.verificationRate === null
                ? 'not verified'
                : formatPercent(entry.verificationRate),
            ]),
          }}
        >
          {/*
            The names here are sentences, not names, so the column
            of them is wide and each title is cut to its opening
            words: the reader is reading the titles, and four words
            of a title say what the article is about. The rest of
            the title is in the hover and in the table.

            The cut is also why the rows carry their slug: two
            articles may begin with the same four words, and a
            chart that keyed its rows by the cut title would give
            them the same key and lose one of them.
          */}
          <RankedBarChart
            rows={(readership.data?.articles ?? []).slice(0, 10).map((entry) => ({
              id: entry.slug,
              label: firstWords(entry.title),
              value: entry.views,
              href: `/articles/${entry.slug}`,
              title: `${entry.title}: ${entry.views} ${entry.views === 1 ? 'read' : 'reads'}`,
            }))}
            gutter="36%"
            emptyText="Nothing has been read yet."
          />
        </ChartFrame>

        {/*
          How much has been written, and how fast.
          It is a measure of the people who write, so it is not on
          a reader's dashboard: a reader is not waiting for the
          corpus to grow.
        */}
        {!readsOnly && (
          <ChartFrame
            className={PANEL}
            title="Articles written"
            description={rangeLabel}
            series={written}
            loading={series.isLoading}
            table={{
              columns: [bucketColumnName(series.data?.bucket ?? bucket), 'Written', 'Published'],
              rows: (series.data?.points ?? []).map((point) => [
                formatBucketLabel(point.at, series.data!.bucket),
                point.articlesCreated,
                point.articlesPublished,
              ]),
            }}
          >
            <LineChart
              series={written}
              points={pointsFor(['articlesCreated', 'articlesPublished'])}
              description="The articles written and published, over time."
              formatValue={formatCompact}
            />
          </ChartFrame>
        )}

        <ChartFrame
          className={PANEL}
          title="Searches"
          loading={series.isLoading}
          description={
            seesEveryRow ? `everybody's searches, ${rangeLabel}` : `your searches, ${rangeLabel}`
          }
          series={searched}
          table={{
            columns: [bucketColumnName(series.data?.bucket ?? bucket), 'Searches', 'Found nothing'],
            rows: (series.data?.points ?? []).map((point) => [
              formatBucketLabel(point.at, series.data!.bucket),
              point.searches,
              point.zeroResultSearches,
            ]),
          }}
        >
          <LineChart
            series={searched}
            points={pointsFor(['searches', 'zeroResultSearches'], searchCoveredFrom)}
            description="The searches made and the searches that found nothing, over time."
            formatValue={formatCompact}
          />
        </ChartFrame>

        <ChartFrame
          className={PANEL}
          title="Readers"
          loading={series.isLoading}
          description={rangeLabel}
          table={{
            columns: [bucketColumnName(series.data?.bucket ?? bucket), 'Reads'],
            rows: (series.data?.points ?? []).map((point) => [
              formatBucketLabel(point.at, series.data!.bucket),
              point.views,
            ]),
          }}
        >
          <LineChart
            series={read}
            points={pointsFor(['views'])}
            description="The articles read, over time."
            formatValue={formatCompact}
          />
        </ChartFrame>

        {/*
          The verdicts people gave about the fixes.
          A verdict is a thing a contributor gives and a reader
          cannot give, so the tally is a measure of the
          contributors' work. The rate is still on the "Most read"
          panel, beside the article it belongs to.
        */}
        {!readsOnly && (
          <ChartFrame
            className={PANEL}
            title="How the fixes are holding"
            loading={summary.isLoading}
            description={`the verdicts people gave, ${rangeLabel}`}
            table={{
              columns: ['Verdict', 'Count'],
              rows: summary.data
                ? [
                    ['Worked', summary.data.verification.worked],
                    ["Didn't work", summary.data.verification.didNotWork],
                    ['Different cause', summary.data.verification.differentCause],
                  ]
                : [],
            }}
          >
            <RankedBarChart
              rows={[
                { id: 'worked', label: 'Worked', value: summary.data?.verification.worked ?? 0 },
                {
                  id: 'did-not-work',
                  label: "Didn't work",
                  value: summary.data?.verification.didNotWork ?? 0,
                },
                {
                  id: 'different-cause',
                  label: 'Different cause',
                  value: summary.data?.verification.differentCause ?? 0,
                },
              ]}
              emptyText="Nobody has verified a fix yet."
            />
          </ChartFrame>
        )}

        {/*
          Where the taxonomy is thin.
          The counts are of the articles the caller may see, so the
          panel describes the corpus the rest of the page describes.
          A contributor files their articles under tags, so a thin
          tag is a gap they can fill. A reader cannot, so the panel
          is not theirs.
        */}
        {canWrite && (
          <ChartFrame
            className={PANEL}
            title="Tag coverage"
            loading={coverage.isLoading}
            description="the thinnest tags first"
            table={{
              columns: ['Tag', 'Articles'],
              rows: thinTags.map((entry) => [entry.tagName, entry.articleCount]),
            }}
          >
            <BarChart
              rows={thinTags.map((entry) => ({
                label: entry.tagName,
                value: entry.articleCount,
              }))}
              color="var(--color-chart-1)"
              emptyText="No tags yet."
              columns={2}
            />
          </ChartFrame>
        )}
      </div>

      {/*
        The work queue.
        Every list in it is an article somebody ought to look at,
        and a reader cannot look at one: they may not revise it and
        they may not give a verdict. So the queue belongs to the
        people who can work through it.
      */}
      {!readsOnly && (
        <section className="mt-5">
          <CardShell title="Articles needing attention">
            <div className="grid gap-4 px-4 py-3 lg:grid-cols-3">
              {(
                [
                  ['Marked out of date', health.data?.outdated ?? []],
                  ['Nobody has touched them', health.data?.stale ?? []],
                  ['Nobody has verified them', health.data?.neverVerified ?? []],
                ] as const
              ).map(([title, entries]) => (
                <div key={title}>
                  <h3 className="micro-label mb-1.5">{title}</h3>
                {entries.length === 0 ? (
                  <p className="text-2xs text-muted-foreground italic">Nothing here.</p>
                ) : (
                  <ul className="space-y-1">
                    {entries.slice(0, 8).map((entry) => (
                      <li key={entry.slug} className="text-2xs">
                        <Link
                          to={`/articles/${entry.slug}`}
                          className="text-foreground hover:underline"
                        >
                          {entry.title}
                        </Link>
                        <span className="tabular ml-1.5 text-muted-foreground">
                          {entry.daysSinceUpdate}d
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              ))}
            </div>
          </CardShell>
        </section>
      )}
    </div>
  );
}

