import type { QueryKind, SearchFilters } from '@iqz-kb/shared';

/**
 * The search's domain types.
 *
 * They are shared by the four pieces of the search (the classifier that reads
 * the query, the builder that turns it into SQL, the service that
 * orchestrates it, and the logger that records what was searched for) so
 * they live in their own file rather than inside one of those four.
 */

/** A query, once it has been classified. */
export interface ClassifiedQuery {
  kind: QueryKind;
  /** The raw query as typed. */
  raw: string;
  /** The query with the stack-trace noise removed, for text search. */
  terms: string;
  exceptionClass: string | null;
  fingerprint: string | null;
  /** The single most informative line, for trigram matching. */
  fragment: string;
  /** Normalised form used to group zero-result searches. */
  normalized: string;
}

/** What the caller asked for. */
export interface SearchParams {
  query: string;
  filters: SearchFilters;
  page: number;
}
