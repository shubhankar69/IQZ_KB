import { Inject, Injectable } from '@nestjs/common';
import type {
  ArticleHealthEntry,
  DashboardArticleHealth,
  DashboardBucket,
  DashboardContributor,
  DashboardContributors,
  DashboardRange,
  DashboardReadership,
  DashboardSummary,
  DashboardTimeseries,
  DashboardTimeseriesPoint,
} from '../../shared';
import { STALE_AFTER_DAYS } from '../../shared';
import { AuditService } from '../../db/audit.service';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/configuration';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { DashboardRepository } from './dashboard.repository';

/**
 * The windows a dashboard may be measured over.
 *
 * A day is the finest the data is kept at and a month is the coarsest
 * that still says something, so the range carries its own bucket: a
 * caller who asks for thirty days gets days, and a caller who asks for
 * a year gets months, because a year of days is three hundred and
 * sixty-five marks on a line and nobody reads a line that thin.
 */
const RANGES: Record<DashboardRange, { days: number; bucket: DashboardBucket }> = {
  '30d': { days: 30, bucket: 'day' },
  '90d': { days: 90, bucket: 'day' },
  '12m': { days: 365, bucket: 'month' },
};

/**
 * The dashboard.
 *
 * The service is the policy: which window a figure is measured over,
 * whose rows it covers, and what a row becomes in the response. The
 * repository is the rows and the queries.
 *
 * The scoping is the same scoping the rest of the application uses, and
 * it is stated here so that the two halves cannot drift: an
 * administrator sees every row, everybody else sees their own, and the
 * articles a reader may not read are not counted for them.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly dashboard: DashboardRepository,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * The numbers at the top of the dashboard.
   */
  async summary(user: AuthenticatedUser, range: DashboardRange): Promise<DashboardSummary> {
    const window = RANGES[range];
    const from = new Date(Date.now() - window.days * 86_400_000);
    const row = await this.dashboard.summary(user, from);

    await this.recordAdminRead(user, '/api/dashboard/summary');

    const total = row.verifications;

    return {
      range,
      scope: this.scope(user),
      articles: {
        published: row.published,
        outdated: row.outdated,
        drafts: row.drafts,
        archived: row.archived,
        neverVerified: row.never_verified,
      },
      period: {
        articlesCreated: row.articles_created,
        articlesPublished: row.articles_published,
        searches: row.searches,
        zeroResultSearches: row.zero_result_searches,
        views: row.views,
      },
      verification: {
        worked: row.worked,
        didNotWork: row.did_not_work,
        differentCause: row.different_cause,
        rate: total === 0 ? 0 : row.worked / total,
      },
    };
  }

  /**
   * The series.
   *
   * The points are built here rather than in the query, because a
   * bucket with nothing in it is a bucket with a zero in it: the query
   * answers with the buckets that have rows, and the empty days and
   * empty months are filled in from the window.
   */
  async timeseries(
    user: AuthenticatedUser,
    range: DashboardRange,
    bucket?: DashboardBucket,
  ): Promise<DashboardTimeseries> {
    const window = RANGES[range];
    const unit = bucket ?? window.bucket;
    const to = new Date();
    const from = new Date(to.getTime() - window.days * 86_400_000);

    const rows = await this.dashboard.timeseries(user, from, unit);

    await this.recordAdminRead(user, '/api/dashboard/timeseries');

    const counts = new Map<string, Record<string, number>>();

    for (const row of rows) {
      const key = bucketKey(new Date(row.at), unit);
      const entry = counts.get(key) ?? {};

      entry[row.series] = Number(row.n);
      counts.set(key, entry);
    }

    const points: DashboardTimeseriesPoint[] = bucketStarts(from, to, unit).map((start) => {
      const entry = counts.get(bucketKey(start, unit)) ?? {};

      return {
        at: start.toISOString(),
        articlesCreated: entry.articlesCreated ?? 0,
        articlesPublished: entry.articlesPublished ?? 0,
        searches: entry.searches ?? 0,
        zeroResultSearches: entry.zeroResultSearches ?? 0,
        views: entry.views ?? 0,
      };
    });

    const first = points[0]?.at ?? from.toISOString();

    return {
      range,
      bucket: unit,
      from: first,
      to: to.toISOString(),
      searchWindowFrom: this.searchWindowFrom(first),
      points,
    };
  }

  /**
   * The people who published the most articles, over the window.
   *
   * The list is a ranking of the window, and the buckets say when: the
   * counts line up with the buckets of the response, one for one, so a
   * reader can see both who published the most and when they did it.
   */
  async contributors(
    user: AuthenticatedUser,
    range: DashboardRange,
    bucket?: DashboardBucket,
  ): Promise<DashboardContributors> {
    const window = RANGES[range];
    const unit = bucket ?? window.bucket;
    const to = new Date();
    const from = new Date(to.getTime() - window.days * 86_400_000);

    const rows = await this.dashboard.contributors(user, from, unit);

    await this.recordAdminRead(user, '/api/dashboard/contributors');

    /**
     * The buckets of the window, first to last.
     *
     * The same ones the series is cut into, so the two charts are
     * read against the same axis.
     */
    const starts = bucketStarts(from, to, unit);
    const keys = starts.map((start) => bucketKey(start, unit));

    /**
     * The counts, per person, per bucket.
     */
    const byPerson = new Map<
      string,
      { id: string; displayName: string; counts: Map<string, number> }
    >();

    for (const row of rows) {
      const key = bucketKey(new Date(row.at), unit);
      const person = byPerson.get(row.id) ?? {
        id: row.id,
        displayName: row.display_name,
        counts: new Map<string, number>(),
      };

      person.counts.set(key, (person.counts.get(key) ?? 0) + Number(row.published_count));
      byPerson.set(row.id, person);
    }

    const people = [...byPerson.values()]
      .map((person) => {
        const counts = keys.map((key) => person.counts.get(key) ?? 0);

        return {
          id: person.id,
          displayName: person.displayName,
          publishedCount: counts.reduce((sum, count) => sum + count, 0),
          counts,
        };
      })
      .sort(
        (a, b) =>
          b.publishedCount - a.publishedCount ||
          a.displayName.localeCompare(b.displayName),
      )
      .slice(0, 10);

    return {
      range,
      bucket: unit,
      from: starts[0]?.toISOString() ?? from.toISOString(),
      to: to.toISOString(),
      buckets: keys,
      people,
    };
  }

  /**
   * The articles people read, over the window.
   */
  async readership(
    user: AuthenticatedUser,
    range: DashboardRange,
    limit: number,
  ): Promise<DashboardReadership> {
    const window = RANGES[range];
    const from = new Date(Date.now() - window.days * 86_400_000);

    const { total, articles } = await this.dashboard.readership(user, from, limit);

    await this.recordAdminRead(user, '/api/dashboard/readership');

    return {
      totalViews: total,
      articles: articles.map((row) => ({
        slug: row.slug,
        title: row.title,
        views: Number(row.views),
        verificationRate: row.verification_rate === null ? null : Number(row.verification_rate),
        updatedAt: new Date(row.updated_at).toISOString(),
      })),
    };
  }

  /**
   * The articles that need somebody to look at them.
   */
  async articleHealth(user: AuthenticatedUser, limit: number): Promise<DashboardArticleHealth> {
    const staleBefore = new Date(Date.now() - STALE_AFTER_DAYS * 86_400_000);
    const lists = await this.dashboard.articleHealth(user, staleBefore, limit);

    await this.recordAdminRead(user, '/api/dashboard/article-health');

    const toEntry = (row: {
      slug: string;
      title: string;
      status: string;
      updated_at: Date | string;
      views: number;
    }): ArticleHealthEntry => ({
      slug: row.slug,
      title: row.title,
      status: row.status as ArticleHealthEntry['status'],
      updatedAt: new Date(row.updated_at).toISOString(),
      views: Number(row.views),
      daysSinceUpdate: daysBetween(new Date(row.updated_at), new Date()),
    });

    return {
      outdated: lists.outdated.map(toEntry),
      stale: lists.stale.map(toEntry),
      neverVerified: lists.neverVerified.map(toEntry),
    };
  }

  /**
   * Whose rows the numbers cover.
   *
   * An administrator sees every row and everybody else sees their own.
   * The dashboard says so in the response, because the same number
   * means two different things: "14 searches" is fourteen searches by
   * everybody for an administrator and fourteen searches by one
   * developer for a developer.
   */
  private scope(user: AuthenticatedUser): 'all' | 'own' {
    return user.role === 'admin' ? 'all' : 'own';
  }

  /**
   * The first moment the search data covers.
   *
   * The search rows are swept on a retention window, so a window longer
   * than that window has no searches in its earlier part. The chart
   * draws what is there and says where the data stops, rather than
   * drawing a line of zeroes that reads as nobody searching.
   */
  private searchWindowFrom(from: string): string {
    const earliest = new Date(Date.now() - this.config.searchRetentionDays * 86_400_000);

    return new Date(Math.max(new Date(from).getTime(), earliest.getTime())).toISOString();
  }

  /**
   * The read is recorded.
   *
   * An administrator's dashboard covers everybody's searches, and a read
   * of other people's searches is something somebody did. A developer
   * sees only their own rows, so there is nothing to record: a person
   * reading their own numbers is not a privileged act, and a table full
   * of those rows would be noise.
   */
  private async recordAdminRead(user: AuthenticatedUser, route: string): Promise<void> {
    if (user.role !== 'admin') return;

    await this.audit.recordSafely(user.id, 'search.read', 'user', user.id, { route });
  }
}

/**
 * The start of the bucket a moment falls in.
 *
 * The key of a bucket is its start, and it is built the same way for
 * the moments the query answered with and for the buckets the service
 * fills in, so a row and a bucket cannot fail to meet because one of
 * them was rounded differently.
 */
function bucketKey(at: Date, unit: DashboardBucket): string {
  if (unit === 'month') {
    return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)).toISOString();
  }

  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())).toISOString();
}

/**
 * The buckets of a window, first to last.
 *
 * The window is closed at both ends: the day the window starts and the
 * day it ends are both in it, because a window of thirty days that
 * counted twenty-nine would be a window that quietly lost a day.
 */
function bucketStarts(from: Date, to: Date, unit: DashboardBucket): Date[] {
  const starts: Date[] = [];

  if (unit === 'month') {
    const last = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1);

    for (
      let cursor = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1);
      cursor <= last;
      cursor = monthAfter(cursor)
    ) {
      starts.push(new Date(cursor));
    }

    return starts;
  }

  const last = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());

  for (
    let cursor = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
    cursor <= last;
    cursor += 86_400_000
  ) {
    starts.push(new Date(cursor));
  }

  return starts;
}

/**
 * The next month after a moment.
 *
 * The first of the month, so the step cannot land on a day that does
 * not exist: the thirty-first of January plus one month is the third of
 * March in a naive arithmetic, and a series of buckets that skips
 * February is a series that lies about the year.
 */
function monthAfter(timestamp: number): number {
  const date = new Date(timestamp);

  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/**
 * How many days apart two moments are.
 */
function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}
