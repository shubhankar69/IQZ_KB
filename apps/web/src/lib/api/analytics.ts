import type { CoverageEntry, UnmetDemandEntry } from '@iqz-kb/shared';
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
};
