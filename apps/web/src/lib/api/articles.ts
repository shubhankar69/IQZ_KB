import type {
  Article,
  ArticleRevision,
  ArticleSummary,
  CreatedShareLink,
  RelatedArticle,
  ShareLink,
  TagSource,
} from '@iqz-kb/shared';
import { del, get, patch, post } from './request';

interface ArticlePayload {
  title: string;
  symptom?: string;
  errorSignature?: string;
  rootCause?: string;
  solutionMd?: string;
  classification?: string;
  /** Attribution: which client the issue came from. `null` clears it. */
  clientId?: string | null;
  /** Attribution: which project the issue came from. `null` clears it. */
  projectId?: string | null;
  /** `null` clears it. */
  versionScope?: string | null;
  /** Each tag carries how it arrived, so the source survives the edit. */
  tags?: Array<{ slug: string; source?: TagSource }>;
  /** Recorded against the version snapshot taken by an edit. */
  editSummary?: string;
}

interface ArticleListParams {
  clientId?: string;
  projectId?: string;
  status?: string;
  /** How many to return. The API caps it at 200. */
  limit?: number;
  /** How many to skip. */
  offset?: number;
}

/**
 * The articles.
 */
export const articleApi = {
  article: (idOrSlug: string, reveal = false) =>
    get<Article>(`/articles/${encodeURIComponent(idOrSlug)}`, reveal ? { reveal: 'true' } : undefined),

  articles: (query: ArticleListParams = {}) =>
    get<ArticleSummary[]>('/articles', {
      clientId: query.clientId,
      projectId: query.projectId,
      status: query.status,
      limit: query.limit,
      offset: query.offset,
    }),

  createArticle: (payload: ArticlePayload) => post<Article>('/articles', payload),

  updateArticle: (id: string, payload: Partial<ArticlePayload>) =>
    patch<Article>(`/articles/${encodeURIComponent(id)}`, payload),

  publishArticle: (id: string) => post<Article>(`/articles/${encodeURIComponent(id)}/publish`),

  markOutdated: (id: string) => post<Article>(`/articles/${encodeURIComponent(id)}/outdated`),

  /** The other half of marking an article outdated. Curators only. */
  markCurrent: (id: string) => post<Article>(`/articles/${encodeURIComponent(id)}/current`),

  archiveArticle: (id: string) => post<Article>(`/articles/${encodeURIComponent(id)}/archive`),

  /** The other half of archiving: puts an archived article back in circulation. Curators only. */
  restore: (id: string) => post<Article>(`/articles/${encodeURIComponent(id)}/restore`),

  /** Removes the article permanently. The API allows the author and curators only. */
  deleteArticle: (id: string) => del<{ ok: boolean }>(`/articles/${encodeURIComponent(id)}`),

  /**
   * The share links of a secret article that still work.
   *
   * A link lets any signed-in colleague open the article, whatever their
   * access to its client. The API allows the author and curators only.
   */
  shareLinks: (id: string) => get<ShareLink[]>(`/articles/${encodeURIComponent(id)}/share-links`),

  /**
   * A new share link, with its token.
   *
   * The token is in this answer and in no other, so the URL is built
   * here and now: `${origin}/articles/${slug}?share=${token}`.
   */
  createShareLink: (id: string) =>
    post<CreatedShareLink>(`/articles/${encodeURIComponent(id)}/share-links`),

  /** Stops a link working. The API allows the author and curators only. */
  revokeShareLink: (id: string, linkId: string) =>
    del<{ ok: boolean }>(
      `/articles/${encodeURIComponent(id)}/share-links/${encodeURIComponent(linkId)}`,
    ),

  revisions: (idOrSlug: string) =>
    get<ArticleRevision[]>(`/articles/${encodeURIComponent(idOrSlug)}/revisions`),

  /**
   * The articles related to this one.
   *
   * The list under an article: the other articles about the same
   * failure, across clients as well as within one. It is found by the
   * same matching the search uses, so an article that a search would
   * have found is an article that is listed here.
   */
  related: (idOrSlug: string) =>
    get<RelatedArticle[]>(`/articles/${encodeURIComponent(idOrSlug)}/related`),

  /**
   * Record that the article was opened.
   *
   * A view is a reader arriving, so it is said out loud rather than
   * inferred from a fetch: the article is fetched again whenever
   * something about it changes, and counting those fetches counted the
   * refetches.
   *
   * The answer is "noted". The counting happens in the background.
   */
  recordView: (id: string) =>
    post<{ ok: boolean }>(`/articles/${encodeURIComponent(id)}/view`),

  duplicateCheck: (title: string, errorSignature?: string) =>
    post<ArticleSummary[]>('/articles/duplicate-check', { title, errorSignature }),
};
