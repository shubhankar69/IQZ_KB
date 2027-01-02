import type { QueryKey } from '@tanstack/react-query';

/**
 * The cache keys.
 *
 * Every key the app uses is written down here, and nowhere else. A key
 * is not a string: it is a promise about what the data is and how fresh
 * it is, shared by the thing that fetches it and the thing that
 * invalidates it. When those are two different literals, one of them
 * eventually is not updated, and the user sees a stale list with no way
 * to tell.
 *
 * This is not hypothetical: the project list was once cached under three
 * different keys while every invalidation targeted one of them, so
 * creating a project in the admin console left the editor and the search
 * filters showing the old list.
 */
export const queryKeys = {
  /** The signed-in user and their client grants. */
  me: (): QueryKey => ['me'],

  /** The clients the user may filter by. */
  clients: (): QueryKey => ['clients'],

  /**
   * Every project.
   *
   * One key, not one per client: the API returns them all and the
   * callers filter, so a second key would be a second cache to keep in
   * step with the first.
   */
  projects: (): QueryKey => ['projects', 'all'],

  /** The tag taxonomy. */
  tags: (): QueryKey => ['tags'],

  /**
   * Every article of a status.
   *
   * A key of its own, because it is a different thing: the ordinary list
   * is a page of articles and this is all of them, and one cache key
   * cannot hold both without one of them overwriting the other.
   */
  allArticles: (statuses: string = 'published'): QueryKey => ['articles', statuses, 'all'],

  /** One article. The reveal flag is part of the key: a masked article and a revealed one are different responses. */
  article: (slug: string, revealed = false): QueryKey => ['article', slug, revealed],

  /**
   * Every version of one article: masked, or revealed.
   *
   * The reveal flag is part of the key, so the two are separate entries
   * in the cache, and a change to the article has to reach both of them.
   * A prefix reaches both; the exact key reaches one of them.
   */
  articleEither: (slug: string): QueryKey => ['article', slug],

  /** The version history of an article. */
  revisions: (slug: string): QueryKey => ['revisions', slug],

  /** The share links of an article that still work. */
  shareLinks: (articleId: string): QueryKey => ['share-links', articleId],

  /**
   * The articles related to an article.
   *
   * Keyed on the slug, like the article itself: the list is about the
   * article being read, and the article is addressed by its slug.
   */
  related: (slug: string): QueryKey => ['related', slug],

  /**
   * The discussion on an article.
   *
   * The reveal flag is part of the key: the bodies of the comments on a
   * `secret` article are withheld, and a withheld answer and a revealed
   * one are two different answers.
   */
  comments: (articleId: string, revealed = false): QueryKey => ['comments', articleId, revealed],

  /**
   * Every version of the discussion on an article: masked, or revealed.
   *
   * A prefix reaches both of them, which is what a change to the thread
   * has to do.
   */
  commentsEither: (articleId: string): QueryKey => ['comments', articleId],

  /** How the fix is doing, and what this developer said about it. */
  verification: (articleId: string, revealed = false): QueryKey => [
    'verification',
    articleId,
    revealed,
  ],

  /**
   * Every version of the verdicts on an article: masked, or revealed.
   */
  verificationEither: (articleId: string): QueryKey => ['verification', articleId],

  /** A search. The filters are part of the key: different filters, different results. */
  search: (params: Record<string, unknown>): QueryKey => ['search', params],

  /** The unmet-demand work queue. */
  unmetDemand: (): QueryKey => ['unmet-demand'],

  /** The signed-in user's own recent searches. */
  mySearches: (): QueryKey => ['my-searches'],

  /**
   * The numbers at the top of the dashboard.
   *
   * The window is part of the key, because the same endpoint answered
   * over a fortnight and over a year are two answers.
   */
  dashboardSummary: (range: string): QueryKey => ['dashboard', 'summary', range],

  /**
   * The dashboard series.
   *
   * The bucket is part of the key as well as the window: a day and a
   * month are two series, and one cache entry cannot hold both.
   */
  dashboardTimeseries: (range: string, bucket: string): QueryKey => [
    'dashboard',
    'timeseries',
    range,
    bucket,
  ],

  /** The articles people read, over the window. */
  dashboardReadership: (range: string): QueryKey => ['dashboard', 'readership', range],

  /** The people who published the most articles, over the window. */
  dashboardContributors: (range: string, bucket: string): QueryKey => [
    'dashboard',
    'contributors',
    range,
    bucket,
  ],

  /** The articles that need somebody to look at them. */
  dashboardArticleHealth: (): QueryKey => ['dashboard', 'article-health'],

  /** The tag coverage, for the dashboard's thin-tag panel. */
  dashboardCoverage: (): QueryKey => ['dashboard', 'coverage'],

  /** The admin console's view of every client, retired ones included. */
  adminClients: (): QueryKey => ['admin', 'clients'],

  /** The admin console's view of the users. */
  adminUsers: (): QueryKey => ['admin', 'users'],

  /** The client access grants. */
  clientAccess: (): QueryKey => ['admin', 'client-access'],

  /** The audit log. */
  auditLog: (params: Record<string, unknown> = {}): QueryKey => ['admin', 'audit-log', params],

  /** The near-duplicate tag worklist. */
  nearDuplicateTags: (): QueryKey => ['tags', 'near-duplicates'],

  /** The shape of the knowledge base: the clients, the projects, the counts. */
  browse: (): QueryKey => ['browse'],

  /** One group's articles. */
  browseArticles: (filter: { clientId?: string; projectId?: string }): QueryKey => [
    'browse',
    'articles',
    filter,
  ],

  /** The tag pairs a curator has decided are not duplicates. */
  ignoredTagSimilarities: (): QueryKey => ['tags', 'near-duplicates', 'ignored'],
} as const;

/**
 * The keys a change to an article invalidates.
 *
 * An edit touches the article, its history, the lists it appears in, and
 * the search results. Writing them down together means the list cannot
 * fall out of step with the thing that changed it.
 */
export const articleKeys = {
  detail: (slug: string): QueryKey[] => [
    queryKeys.articleEither(slug),
    queryKeys.revisions(slug),
  ],
  /**
   * The lists an article appears in.
   *
   * These are prefix keys: `['articles']` covers every status, and
   * `['search']` covers every set of search filters. A narrower key would
   * invalidate one result set and leave the rest stale.
   *
   * The browse tree counts only the published and outdated articles, so
   * publishing one puts it in the tree and archiving one takes it out.
   * The tree is a list of articles like any other, and it was the one
   * list that no article change reached.
   */
  lists: (): QueryKey[] => [['articles'], ['search'], ['browse']],
};

/**
 * The keys a change to the taxonomy invalidates.
 *
 * A tag is not only in the taxonomy list: every article summary carries
 * the tags it is filed under, and the search facets are counted from
 * them. Deleting a tag therefore touches all three.
 */
export const tagKeys = {
  list: (): QueryKey[] => [['tags'], ['articles'], ['search'], ['browse']],
};
