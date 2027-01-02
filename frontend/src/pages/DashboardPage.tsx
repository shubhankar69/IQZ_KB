import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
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

  const contributors = useQuery({
    queryKey: queryKeys.dashboardContributors(range, bucket),
    queryFn: () => api.contributors(range, bucket),
  });

  const health = useQuery({
    queryKey: queryKeys.dashboardArticleHealth(),
    queryFn: () => api.articleHealth(),
  });

  const coverage = useQuery({
    queryKey: queryKeys.dashboardCoverage(),
    queryFn: () => api.coverage(),
  });

  /**
   * The window the numbers are over, in words.
   */
  const rangeLabel =
    range === '12m' ? 'the last 12 months' : `the last ${range.replace('d', ' days')}`;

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
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <StatTile
              label={isCurator ? 'Searches' : 'Your searches'}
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
            <StatTile
              label="Never verified"
              value={String(summary.data.articles.neverVerified)}
              tone={summary.data.articles.neverVerified > 0 ? 'warning' : 'neutral'}
              hint="of the articles in circulation"
            />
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
      */}
      <div className="grid gap-5 xl:grid-cols-2">
          {/*
            The rankings come first.

            They are the two answers a reader opens the dashboard
            for: who is putting the work in, and what is being read.
            The panels below them are the trends behind those
            answers.
          */}
          <ChartFrame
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
                label: entry.displayName,
                value: entry.publishedCount,
                title: `${entry.displayName}: ${entry.publishedCount} published ${
                  entry.publishedCount === 1 ? 'article' : 'articles'
                }`,
              }))}
              emptyText={`Nobody published an article ${rangeLabel}.`}
            />
          </ChartFrame>

          <ChartFrame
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
            */}
            <RankedBarChart
              rows={(readership.data?.articles ?? []).slice(0, 10).map((entry) => ({
                label: firstWords(entry.title),
                value: entry.views,
                href: `/articles/${entry.slug}`,
                title: `${entry.title}: ${entry.views} ${entry.views === 1 ? 'read' : 'reads'}`,
              }))}
              gutter="36%"
              emptyText="Nothing has been read yet."
            />
          </ChartFrame>

          <ChartFrame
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

          <ChartFrame
            title="Searches"
            loading={series.isLoading}
            description={
              summary.data?.scope === 'all'
                ? `everybody's searches, ${rangeLabel}`
                : `your searches, ${rangeLabel}`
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

          <ChartFrame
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
                { label: 'Worked', value: summary.data?.verification.worked ?? 0 },
                { label: "Didn't work", value: summary.data?.verification.didNotWork ?? 0 },
                {
                  label: 'Different cause',
                  value: summary.data?.verification.differentCause ?? 0,
                },
              ]}
              emptyText="Nobody has verified a fix yet."
            />
          </ChartFrame>

          <ChartFrame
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
            />
          </ChartFrame>
      </div>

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
    </div>
  );
}

