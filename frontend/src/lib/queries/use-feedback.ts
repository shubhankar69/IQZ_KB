import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { queryKeys } from '../query-keys';

/**
 * How the fix is doing, and what this developer said about it.
 *
 * The reveal flag is part of the key: the notes of a `secret` article are
 * withheld, and a withheld answer and a revealed one are two different
 * answers.
 */
export function useVerification(articleId: string | undefined, reveal = false) {
  return useQuery({
    queryKey: queryKeys.verification(articleId ?? '', reveal),
    queryFn: () => api.verificationSummary(articleId!, reveal),
    enabled: Boolean(articleId),
    staleTime: 30_000,
  });
}

/**
 * The discussion on an article.
 *
 * The reveal flag is part of the key, for the same reason: the bodies of
 * the comments on a `secret` article are withheld until the reader asks
 * for them.
 */
export function useComments(articleId: string | undefined, reveal = false) {
  return useQuery({
    queryKey: queryKeys.comments(articleId ?? '', reveal),
    queryFn: () => api.comments(articleId!, reveal),
    enabled: Boolean(articleId),
  });
}
