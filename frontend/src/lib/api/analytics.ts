import type {
  CoverageEntry,
  DashboardArticleHealth,
  DashboardBucket,
  DashboardContributors,
  DashboardRange,
  DashboardReadership,
  DashboardSummary,
  DashboardTimeseries,
  UnmetDemandEntry,
} from '../../shared';
import { get } from './request';

/** One of a user's own recent searches. */
interface RecentSearch {
  id: string;
  rawQuery: string;
  normalizedQuery: string;
  kind: string;
  resultCount: number;
  createdAt: string;
}

/**
 * The dashboards.
 *
 * The unmet-demand view is the raw material for deciding what to write
 * next: it turns the knowledge base from a passive archive into a ranked
 * work queue.
 *
 * The coverage view is the other half of the same question: what the
 * knowledge base already answers, and where the gaps are between them.
 */
export const analyticsApi = {
  unmetDemand: () => get<UnmetDemandEntry[]>('/dashboard/unmet-demand'),

  coverage: () => get<CoverageEntry[]>('/dashboard/coverage'),

  mySearches: () => get<RecentSearch[]>('/me/searches'),

  /** The numbers at the top of the dashboard. */
  summary: (range: DashboardRange) => get<DashboardSummary>('/dashboard/summary', { range }),

  /** The series, one point per bucket. */
  timeseries: (range: DashboardRange, bucket: DashboardBucket) =>
    get<DashboardTimeseries>('/dashboard/timeseries', { range, bucket }),

  /** The articles people read, over the window. */
  readership: (range: DashboardRange) => get<DashboardReadership>('/dashboard/readership', { range }),

  /** The people who published the most articles, over the window. */
  contributors: (range: DashboardRange, bucket: DashboardBucket) =>
    get<DashboardContributors>('/dashboard/contributors', { range, bucket }),

  /** The articles that need somebody to look at them. */
  articleHealth: () => get<DashboardArticleHealth>('/dashboard/article-health'),
};
