import { describe, expect, it, vi } from 'vitest';
import { DashboardService } from './dashboard.service';
import type { DashboardRepository } from './dashboard.repository';
import type { AuditService } from '../../db/audit.service';
import type { AppConfig } from '../../config/configuration';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The dashboard.
 *
 * The numbers are only worth reading if they mean what they say. Two
 * things have to hold: the counts cover the rows the caller may read,
 * and the buckets are complete, because a day that is missing from a
 * chart reads as a day with nothing in it and is not the same thing.
 */

const admin = { id: 'admin-1', role: 'admin' } as unknown as AuthenticatedUser;
const editor = { id: 'editor-1', role: 'editor' } as unknown as AuthenticatedUser;
const developer = { id: 'dev-1', role: 'developer' } as unknown as AuthenticatedUser;

function config(retentionDays = 90): AppConfig {
  return { searchRetentionDays: retentionDays } as AppConfig;
}

function build(options: { retentionDays?: number } = {}) {
  const dashboard = {
    summary: vi.fn(async () => ({
      published: 128,
      outdated: 9,
      drafts: 12,
      archived: 3,
      never_verified: 41,
      articles_created: 14,
      articles_published: 11,
      searches: 220,
      zero_result_searches: 37,
      views: 480,
      total_views: 900,
      worked: 60,
      did_not_work: 8,
      different_cause: 5,
      verifications: 73,
    })),
    timeseries: vi.fn(async () => []),
    readership: vi.fn(async () => ({ total: 480, articles: [] })),
    contributors: vi.fn(async () => []),
    articleHealth: vi.fn(async () => ({ outdated: [], stale: [], neverVerified: [] })),
  } as unknown as DashboardRepository;

  const audit = {
    recordSafely: vi.fn(async () => true),
  } as unknown as AuditService;

  const service = new DashboardService(
    dashboard,
    audit,
    config(options.retentionDays),
  );

  return { service, dashboard, audit };
}

describe('the summary', () => {
  it('answers with the counts', async () => {
    const { service } = build();

    const summary = await service.summary(admin, '30d');

    expect(summary.articles.published).toBe(128);
    expect(summary.articles.neverVerified).toBe(41);
    expect(summary.period.articlesCreated).toBe(14);
    expect(summary.period.zeroResultSearches).toBe(37);
  });

  /**
   * The share of the verdicts that said the fix worked.
   */
  it('gives the rate of the verdicts that worked', async () => {
    const { service } = build();

    const summary = await service.summary(admin, '30d');

    expect(summary.verification.rate).toBeCloseTo(60 / 73, 5);
  });

  /**
   * No verdicts at all is a rate of zero and not a division by zero.
   */
  it('gives a rate of zero when nobody has verified anything', async () => {
    const { service, dashboard } = build();

    (dashboard.summary as ReturnType<typeof vi.fn>).mockResolvedValue({
      verifications: 0,
      worked: 0,
    });

    const summary = await service.summary(admin, '30d');

    expect(summary.verification.rate).toBe(0);
  });

  /**
   * An administrator sees every row and everybody else sees their own.
   */
  it('says whose rows the numbers cover', async () => {
    const { service } = build();

    expect((await service.summary(admin, '30d')).scope).toBe('all');
    expect((await service.summary(developer, '30d')).scope).toBe('own');
  });

  it('records the read when the caller is an administrator', async () => {
    const { service, audit } = build();

    await service.summary(admin, '30d');

    expect(audit.recordSafely).toHaveBeenCalledTimes(1);
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBe('search.read');
  });

  /**
   * A developer sees only their own rows, so there is nothing to record.
   */
  it('records nothing when the caller is not an administrator', async () => {
    const { service, audit } = build();

    await service.summary(developer, '30d');

    expect(audit.recordSafely).not.toHaveBeenCalled();
  });
});

describe('the series', () => {
  it('fills the empty buckets with a zero', async () => {
    const { service } = build();

    const series = await service.timeseries(admin, '30d');

    // Thirty days, the first of them and the last of them, and every
    // day between them.
    expect(series.points).toHaveLength(31);
    expect(series.points[0]!.articlesCreated).toBe(0);
    expect(series.points[30]!.searches).toBe(0);
  });

  /**
   * The buckets are the days of the window, and they start at the
   * beginning of the day the window starts.
   */
  it('starts the buckets at the beginning of a day', async () => {
    const { service } = build();

    const series = await service.timeseries(admin, '30d');

    const first = new Date(series.points[0]!.at);

    expect(first.getUTCHours()).toBe(0);
    expect(first.getUTCMinutes()).toBe(0);
  });

  it('counts what the query found', async () => {
    const { service, dashboard } = build();

    const today = new Date();
    const bucket = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
    ).toISOString();

    (dashboard.timeseries as ReturnType<typeof vi.fn>).mockResolvedValue([
      { series: 'articlesCreated', at: bucket, n: 4 },
      { series: 'searches', at: bucket, n: 9 },
    ]);

    const series = await service.timeseries(admin, '30d');
    const last = series.points[series.points.length - 1]!;

    expect(last.at).toBe(bucket);
    expect(last.articlesCreated).toBe(4);
    expect(last.searches).toBe(9);
    expect(last.views).toBe(0);
  });

  it('uses months for a window of a year', async () => {
    const { service } = build();

    const series = await service.timeseries(admin, '12m');

    expect(series.bucket).toBe('month');
    expect(series.points.length).toBeGreaterThan(0);
    expect(series.points.length).toBeLessThanOrEqual(13);
  });

  /**
   * The search rows are swept, so a long window has no searches in its
   * earlier part. The chart has to be able to say where the data
   * stops.
   */
  it('says where the search data starts', async () => {
    const { service } = build({ retentionDays: 90 });

    const series = await service.timeseries(admin, '12m');

    const from = new Date(series.searchWindowFrom).getTime();
    const ninetyDaysAgo = Date.now() - 90 * 86_400_000;

    expect(from).toBeGreaterThanOrEqual(ninetyDaysAgo - 1000);
    expect(from).toBeGreaterThan(new Date(series.from).getTime());
  });

  it('starts the search window at the window when the window is the shorter one', async () => {
    const { service } = build({ retentionDays: 3650 });

    const series = await service.timeseries(admin, '30d');

    expect(series.searchWindowFrom).toBe(series.from);
  });
});

describe('the contributors', () => {
  it('answers with the people and their counts', async () => {
    const { service, dashboard } = build();

    (dashboard.contributors as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: 'u2',
        display_name: 'Grace Hopper',
        at: new Date('2026-12-05T00:00:00Z'),
        published_count: 3,
      },
      {
        id: 'u2',
        display_name: 'Grace Hopper',
        at: new Date('2026-12-09T00:00:00Z'),
        published_count: 2,
      },
    ]);

    const contributors = await service.contributors(admin, '30d');

    expect(contributors.people).toHaveLength(1);
    expect(contributors.people[0]!.displayName).toBe('Grace Hopper');
    expect(contributors.people[0]!.publishedCount).toBe(5);
  });

  /**
   * The counts line up with the buckets of the window, one for one, so
   * a bucket they published nothing in is a zero and not a gap.
   */
  it('lines the counts up with the buckets of the window', async () => {
    const { service, dashboard } = build();

    (dashboard.contributors as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: 'u2',
        display_name: 'Grace Hopper',
        at: new Date('2026-12-05T00:00:00Z'),
        published_count: 3,
      },
    ]);

    const contributors = await service.contributors(admin, '30d');

    expect(contributors.people[0]!.counts).toHaveLength(contributors.buckets.length);
    expect(contributors.people[0]!.counts.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('records the read when the caller is an administrator', async () => {
    const { service, audit } = build();

    await service.contributors(admin, '30d');

    expect(audit.recordSafely).toHaveBeenCalledTimes(1);
  });
});

describe('the readership', () => {
  it('answers with the articles and the total', async () => {
    const { service, dashboard } = build();

    (dashboard.readership as ReturnType<typeof vi.fn>).mockResolvedValue({
      total: 480,
      articles: [
        {
          slug: 'hikari-pool-exhausted',
          title: 'Connection pool exhausted',
          views: 92,
          verification_rate: 0.8,
          updated_at: new Date('2026-11-01T00:00:00Z'),
        },
      ],
    });

    const readership = await service.readership(admin, '30d', 10);

    expect(readership.totalViews).toBe(480);
    expect(readership.articles[0]!.slug).toBe('hikari-pool-exhausted');
    expect(readership.articles[0]!.verificationRate).toBeCloseTo(0.8, 5);
  });

  /**
   * An article nobody has verified has no rate, and the difference
   * between "nobody has said" and "nobody has said it worked" is the
   * difference between null and zero.
   */
  it('leaves the rate empty for an article nobody has verified', async () => {
    const { service, dashboard } = build();

    (dashboard.readership as ReturnType<typeof vi.fn>).mockResolvedValue({
      total: 1,
      articles: [
        {
          slug: 'new',
          title: 'New',
          views: 1,
          verification_rate: null,
          updated_at: new Date('2026-11-01T00:00:00Z'),
        },
      ],
    });

    const readership = await service.readership(admin, '30d', 10);

    expect(readership.articles[0]!.verificationRate).toBeNull();
  });
});

describe('the article health', () => {
  it('answers with the three lists', async () => {
    const { service, dashboard } = build();

    (dashboard.articleHealth as ReturnType<typeof vi.fn>).mockResolvedValue({
      outdated: [
        {
          slug: 'old',
          title: 'Old',
          status: 'outdated',
          updated_at: new Date('2024-01-01T00:00:00Z'),
          views: 12,
        },
      ],
      stale: [],
      neverVerified: [],
    });

    const health = await service.articleHealth(admin, 10);

    expect(health.outdated[0]!.slug).toBe('old');
    expect(health.outdated[0]!.status).toBe('outdated');
    expect(health.outdated[0]!.daysSinceUpdate).toBeGreaterThan(500);
  });
});

describe('the scope of the searches', () => {
  /**
   * An editor is not an administrator. The rule that lets an
   * administrator read other people's searches is a rule about raw
   * text, and it is not widened to a second role without a reason.
   */
  it('treats an editor as a reader of their own rows', async () => {
    const { service, audit } = build();

    await service.summary(editor, '30d');

    expect(audit.recordSafely).not.toHaveBeenCalled();
    expect((await service.summary(editor, '30d')).scope).toBe('own');
  });
});
