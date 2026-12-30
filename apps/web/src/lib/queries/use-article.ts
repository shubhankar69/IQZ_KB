import { useQuery } from '@tanstack/react-query';
import type { ArticleSummary } from '@iqz-kb/shared';
import { api } from '../api';
import { queryKeys } from '../query-keys';

/**
 * One article.
 *
 * The reveal flag is part of the cache key: a masked article and a
 * revealed one are different responses, and a revealed article should not
 * be served from a cache filled with masked ones.
 *
 * `shared` says the article is being read through a share link. Such a
 * link can be revoked while the page is open, and the whole point of
 * revoking one is that it stops working, so the page checks again when
 * the reader comes back to the tab. Without it the article would sit on
 * the screen until the reader navigated away, which is the opposite of
 * what a revocation is for.
 */
export function useArticle(slug: string, revealed = false, shared = false) {
  return useQuery({
    queryKey: queryKeys.article(slug, revealed),
    queryFn: () => api.article(slug, revealed),
    enabled: Boolean(slug),
    refetchOnWindowFocus: shared,
  });
}

/**
 * The version history of an article.
 */
export function useRevisions(slug: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.revisions(slug),
    queryFn: () => api.revisions(slug),
    enabled: enabled && Boolean(slug),
    staleTime: 30_000,
  });
}

/**
 * The articles related to the one being read.
 *
 * They are fetched on their own rather than with the article, so a
 * reader who came for the fix is not kept waiting for a list that sits
 * at the bottom of the page.
 */
export function useRelated(slug: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.related(slug),
    queryFn: () => api.related(slug),
    enabled: enabled && Boolean(slug),
    staleTime: 30_000,
  });
}

/**
 * Every article of the given statuses.
 *
 * A page is right for a list somebody scrolls. It is wrong for a working
 * set, where what is missing looks lost: the browse view's drafts are
 * all of them, not the first fifty.
 *
 * So this walks the pages until there are none left. The API answers with
 * two hundred at a time, which is its cap.
 *
 * `enabled` is for the callers that only want the answer when it is
 * already there or when the reader can act on it. The navigation's draft
 * count asks for nothing on behalf of a reader who cannot write.
 */
export function useAllArticles(statuses: string[] = ['published'], enabled = true) {
  return useQuery({
    queryKey: queryKeys.allArticles(statuses.join(',')),
    enabled,
    queryFn: async () => {
      const limit = 200;
      const all: ArticleSummary[] = [];

      for (const status of statuses) {
        for (let offset = 0; ; offset += limit) {
          const page = await api.articles({ status, limit, offset });
          all.push(...page);

          // A short page is the last one.
          if (page.length < limit) break;
        }
      }

      // The statuses come back one list at a time, each ordered by when
      // the article was last touched. Merged, they are not, so they are
      // put back in order here.
      return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    staleTime: 30_000,
  });
}
