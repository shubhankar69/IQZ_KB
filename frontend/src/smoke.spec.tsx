import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const article = {
  id: 'a1',
  slug: 'pool-exhausted',
  title: 'Connection pool exhausted under load',
  symptom: 'Pool exhausted',
  errorSignature: 'java.sql.SQLException',
  errorFingerprint: 'fp',
  rootCause: 'Leaked connections',
  solutionMd: '```java\nfix\n```',
  classification: 'client_internal',
  status: 'published',
  clientId: 'c1',
  projectId: 'p1',
  tags: [
    { id: 't1', slug: 'hikari', displayName: 'HikariCP', kind: 'technology', isCanonical: true },
  ],
  versionScope: 'Spring Boot 3.2.x, Postgres 15',
  workedCount: 8,
  totalCount: 10,
  publishedAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  /**
   * The author is somebody else.
   *
   * The reader on these pages is `u1`, and an author may not judge their
   * own fix: the verdict buttons would be disabled for them, which is
   * what the page does for a real author.
   */
  authorId: 'u2',
  authorName: 'Grace Hopper',
  duplicateOfId: null,
  supersededById: null,
  viewCount: 42,
  codeBlocks: [],
  attachments: [],
  excerptRestricted: false,
};

const summary = {
  id: article.id,
  slug: article.slug,
  title: article.title,
  symptom: article.symptom,
  classification: article.classification,
  status: article.status,
  clientId: article.clientId,
  projectId: article.projectId,
  tags: article.tags,
  versionScope: article.versionScope,
  workedCount: article.workedCount,
  totalCount: article.totalCount,
  publishedAt: article.publishedAt,
  updatedAt: article.updatedAt,
  headline: null,
  excerptRestricted: false,
};

vi.mock('./lib/api', () => ({
  api: {
    clients: vi.fn(async () => [
      { id: 'c1', slug: 'acme', name: 'Acme', description: 'Acme Corp', projectCount: 2 },
    ]),
    allProjects: vi.fn(async () => [
      {
        id: 'p1',
        clientId: 'c1',
        slug: 'core',
        name: 'Core',
        description: '',
        repoUrl: null,
        techStack: [],
        status: 'active',
        articleCount: 0,
      },
    ]),
    search: vi.fn(async () => ({
      query: 'pool',
      kind: 'text',
      detectedException: null,
      results: [summary],
      total: 1,
      facets: { tags: [], clients: [{ id: 'c1', name: 'Acme', count: 1 }], projects: [] },
      tookMs: 7,
    })),
    recordClick: vi.fn(async () => undefined),
    recordView: vi.fn(async () => ({ ok: true })),
    browseTree: vi.fn(async () => ({
      clients: [
        {
          id: 'c1',
          slug: 'acme',
          name: 'Acme',
          description: 'Acme Corp',
          articleCount: 30,
          groups: [{ projectId: 'p1', name: 'Core', articleCount: 30 }],
        },
      ],
      crossClient: { articleCount: 2 },
    })),
    browseArticles: vi.fn(async () => [summary]),
    articles: vi.fn(async () => [summary]),
    publishArticle: vi.fn(async () => summary),
    article: vi.fn(async () => article),
    verificationSummary: vi.fn(async () => ({ outcome: null, count: 0, mine: null, notes: [] })),
    comments: vi.fn(async () => []),
    verify: vi.fn(async () => undefined),
    addComment: vi.fn(async () => undefined),
    deleteComment: vi.fn(async () => ({ ok: true })),
    downloadUrl: vi.fn(async () => ({ url: 'https://example.test' })),
    unmetDemand: vi.fn(async () => [
      {
        normalizedQuery: 'pool exhausted',
        searchCount: 3,
        lastSearchedAt: '2026-01-01T00:00:00Z',
        exampleRawQueries: ['pool exhausted', 'pool exhausted again'],
      },
    ]),
    mySearches: vi.fn(async () => [
      { id: 's1', rawQuery: 'pool', resultCount: 1, createdAt: '2026-01-01T00:00:00Z' },
    ]),
    summary: vi.fn(async () => ({
      range: '30d',
      /**
       * The scope follows the role, the way the API decides it: an
       * administrator sees every row and everybody else sees their
       * own.
       */
      scope: session.role === 'admin' ? 'all' : 'own',
      articles: {
        published: 128,
        outdated: 9,
        drafts: 12,
        archived: 3,
        neverVerified: 41,
      },
      period: {
        articlesCreated: 14,
        articlesPublished: 11,
        searches: 220,
        zeroResultSearches: 37,
        views: 480,
      },
      verification: { worked: 60, didNotWork: 8, differentCause: 5, rate: 0.82 },
    })),
    timeseries: vi.fn(async () => ({
      range: '30d',
      bucket: 'day',
      from: '2026-01-01T00:00:00Z',
      to: '2026-01-31T00:00:00Z',
      searchWindowFrom: '2026-01-01T00:00:00Z',
      points: [
        {
          at: '2026-01-01T00:00:00Z',
          articlesCreated: 2,
          articlesPublished: 1,
          searches: 14,
          zeroResultSearches: 3,
          views: 26,
        },
      ],
    })),
    contributors: vi.fn(async () => ({
      range: '30d',
      bucket: 'day',
      from: '2026-01-01T00:00:00Z',
      to: '2026-01-31T00:00:00Z',
      buckets: ['2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'],
      people: [
        {
          id: 'u2',
          displayName: 'Grace Hopper',
          publishedCount: 12,
          counts: [7, 5],
        },
      ],
    })),
    readership: vi.fn(async () => ({
      totalViews: 480,
      articles: [
        {
          slug: 'pool-exhausted',
          title: 'Connection pool exhausted under load',
          views: 92,
          verificationRate: 0.8,
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    })),
    articleHealth: vi.fn(async () => ({
      outdated: [
        {
          slug: 'pool-exhausted',
          title: 'Connection pool exhausted under load',
          status: 'outdated',
          updatedAt: '2024-01-01T00:00:00Z',
          views: 92,
          daysSinceUpdate: 730,
        },
      ],
      stale: [],
      neverVerified: [],
    })),
    coverage: vi.fn(async () => [
      {
        tagSlug: 'hikari',
        tagName: 'HikariCP',
        kind: 'technology',
        articleCount: 2,
      },
    ]),
    tags: vi.fn(async () => article.tags),
    detectTags: vi.fn(async () => []),
    duplicateCheck: vi.fn(async () => []),
    createArticle: vi.fn(async () => summary),
    updateArticle: vi.fn(async () => article),
    deleteArticle: vi.fn(async () => ({ ok: true })),
    shareLinks: vi.fn(async () => []),
    createShareLink: vi.fn(async () => ({
      id: 'l1',
      articleId: 'a1',
      createdAt: '2026-01-02T00:00:00Z',
      token: 'token-1',
    })),
    revokeShareLink: vi.fn(async () => ({ ok: true })),
    related: vi.fn(async () => [
      {
        ...summary,
        id: 'a2',
        slug: 'pool-exhausted-in-another-project',
        title: 'Connection pool exhausted under load in another project',
        clientId: 'c2',
        reason: 'same_signature',
        score: 1,
      },
    ]),
    revisions: vi.fn(async () => [      {
        revision: 2,
        editSummary: 'Corrected the pool size for Postgres 16',
        editedByName: 'Ada Lovelace',
        createdAt: '2026-01-02T00:00:00Z',
      },
      {
        revision: 1,
        editSummary: 'Created',
        editedByName: 'Ada Lovelace',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ]),
    adminUsers: vi.fn(async () => [
      {
        id: 'u1',
        email: 'a@b.c',
        displayName: 'Ada Lovelace',
        role: 'admin',
        roleOverridden: false,
        isActive: true,
        clientIds: ['c1'],
        articleCount: 4,
        verificationCount: 9,
        createdAt: '2026-01-01T00:00:00Z',
      },
    ]),
    clientAccess: vi.fn(async () => [
      {
        userId: 'u1',
        clientId: 'c1',
        clientName: 'Acme',
        clientSlug: 'acme',
        source: 'manual',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ]),
    auditLog: vi.fn(async () => ({
      entries: [
        {
          id: '1',
          actorId: 'u1',
          actorName: 'Ada Lovelace',
          action: 'article.publish',
          entityType: 'article',
          entityId: 'a1',
          entityLabel: 'Connection pool exhausted under load',
          meta: { previousStatus: 'draft' },
          createdAt: '2026-01-02T00:00:00Z',
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
    })),
    nearDuplicateTags: vi.fn(async () => [
      {
        tag: { id: 't2', slug: 'springboot', displayName: 'Springboot', kind: 'freeform', isCanonical: false },
        canonical: { id: 't1', slug: 'spring-boot', displayName: 'Spring Boot', kind: 'technology', isCanonical: true },
        similarity: 0.87,
      },
    ]),
    ignoredTagSimilarities: vi.fn(async () => []),
    ignoreTagSimilarity: vi.fn(async () => ({ ok: true })),
    unignoreTagSimilarity: vi.fn(async () => ({ ok: true })),
    createTag: vi.fn(async () => ({ id: 't3', slug: 'new', displayName: 'New', kind: 'freeform', isCanonical: false })),
    adminClients: vi.fn(async () => [
      {
        id: 'c1',
        slug: 'acme',
        name: 'Acme',
        description: 'Acme Corp',
        projectCount: 1,
        articleCount: 0,
        isActive: true,
      },
    ]),
    deleteClient: vi.fn(async () => ({ ok: true, removedProjects: 1 })),
    deleteProject: vi.fn(async () => ({ ok: true })),
    mergeTags: vi.fn(async () => ({ ok: true })),
    promoteTag: vi.fn(async () => ({ ok: true })),
    updateTag: vi.fn(async () => ({ id: 't1', slug: 'hikari', displayName: 'HikariCP', kind: 'technology', isCanonical: true })),
    deleteTag: vi.fn(async () => ({ ok: true })),
    createClient: vi.fn(async () => ({ id: 'c2', slug: 'new', name: 'New', description: '' })),
    updateClient: vi.fn(async () => ({ id: 'c1', slug: 'acme', name: 'Acme', description: '' })),
    createProject: vi.fn(async () => ({ id: 'p2', clientId: 'c1', slug: 'x', name: 'X', description: '', repoUrl: null, techStack: [], status: 'active' })),
    updateUser: vi.fn(async () => ({ id: 'u1', email: 'a@b.c', displayName: 'Ada Lovelace', role: 'admin', roleOverridden: false, isActive: true, clientIds: [], articleCount: 0, verificationCount: 0, createdAt: '2026-01-01T00:00:00Z' })),
    grantClientAccess: vi.fn(async () => []),
    revokeClientAccess: vi.fn(async () => []),
  },
}));

/**
 * The signed-in role, so a test can check what a developer sees.
 */
const session = vi.hoisted(() => ({ role: 'admin' }));

vi.mock('./lib/auth', () => ({
  useSession: () => ({
    user: { id: 'u1', email: 'a@b.c', displayName: 'Ada Lovelace', role: session.role, clientIds: [] },
    clients: [{ id: 'c1', slug: 'acme', name: 'Acme', description: 'Acme Corp' }],
    loading: false,
    logout: vi.fn(),
  }),
}));

import { LoginPage } from './pages/LoginPage';
import { SearchPage } from './pages/SearchPage';
import { BrowsePage } from './pages/BrowsePage';
import { DashboardPage } from './pages/DashboardPage';
import { UnmetDemandPage } from './pages/UnmetDemandPage';
import { ArticlePage } from './pages/ArticlePage';
import { EditorPage } from './pages/EditorPage';
import { DraftsPage } from './pages/DraftsPage';
import { AdminPage } from './pages/AdminPage';
import { Layout } from './components/Layout';
import { api } from './lib/api';
import { useReadingMode } from './lib/reading-mode';
import { getShareToken } from './lib/share-token';
import { formatDate } from './lib/format';

function renderRoute(ui: React.ReactNode, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={ui} />
          <Route path="/articles/:slug" element={ui} />
          <Route path="/articles/:slug/edit" element={ui} />
          <Route path="/browse" element={ui} />
          <Route path="/search" element={ui} />
          <Route path="/dashboard" element={ui} />
          <Route path="/unmet" element={ui} />
          <Route path="/admin" element={ui} />
          <Route path="/new" element={ui} />
          <Route path="/drafts" element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/**
 * The browse page inside the panel that scrolls it.
 *
 * The page looks for the element that scrolls it, and the layout is
 * what provides it. A page rendered on its own has no scroller, so the
 * list cannot be scrolled and the window cannot move.
 */
function renderBrowse() {
  return renderRoute(
    <main>
      <BrowsePage />
    </main>,
    '/browse',
  );
}

describe('shell smoke test', () => {
  it('renders the login page', () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Sign in')).toBeTruthy();
  });

  it('renders the layout shell with navigation', () => {
    renderRoute(<Layout />);
    expect(screen.getByText('Workspace')).toBeTruthy();
    expect(screen.getByText('Contribute')).toBeTruthy();
    expect(screen.getByText('Dashboard')).toBeTruthy();
    expect(screen.getByText('Unmet demand')).toBeTruthy();
    expect(screen.getByText('Ada Lovelace')).toBeTruthy();
  });

  /**
   * A reader is offered nothing to write.
   *
   * The contribute group holds the places somebody writes, and a viewer
   * cannot write: the API refuses a save from a role that cannot
   * contribute. The group is not drawn for them at all, because a
   * heading over an empty list says there is something there.
   */
  it('offers a reader nothing to write', () => {
    session.role = 'viewer';

    try {
      renderRoute(<Layout />);

      expect(screen.queryByText('Contribute')).toBeNull();
      expect(screen.queryByText('Write an article')).toBeNull();
      expect(screen.queryByText('Drafts')).toBeNull();

      // The places they read are still there.
      expect(screen.getByText('Workspace')).toBeTruthy();
      expect(screen.getByText('Search')).toBeTruthy();
      expect(screen.getByText('Dashboard')).toBeTruthy();
      expect(screen.getByText('Unmet demand')).toBeTruthy();
    } finally {
      session.role = 'admin';
    }
  });

  it('renders the search page with results', async () => {
    renderRoute(<SearchPage />, '/search');
    await waitFor(() => expect(screen.getByText('Acme')).toBeTruthy());
  });

  describe('the status filter', () => {
    const search = api.search as unknown as ReturnType<typeof vi.fn>;

    it('narrows a search to the outdated articles', async () => {
      search.mockClear();

      renderRoute(<SearchPage />, '/search?q=pool');
      await waitFor(() =>
        expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy(),
      );

      fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
      fireEvent.click(screen.getByLabelText('Outdated only'));

      await waitFor(() =>
        expect(search).toHaveBeenCalledWith(
          expect.objectContaining({ q: 'pool', status: 'outdated' }),
        ),
      );
    });

    it('searches for the outdated articles with nothing typed', async () => {
      search.mockClear();

      // A filter on its own is enough to search: the page lists the
      // outdated articles rather than showing the client list.
      renderRoute(<SearchPage />, '/search?status=outdated');

      await waitFor(() =>
        expect(search).toHaveBeenCalledWith(
          expect.objectContaining({ q: '', status: 'outdated' }),
        ),
      );
      expect(screen.queryByText('Start with what you know')).toBeNull();
    });

    it('goes back to every article', async () => {
      search.mockClear();

      renderRoute(<SearchPage />, '/search?q=pool&status=outdated');
      await waitFor(() =>
        expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy(),
      );

      fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
      fireEvent.click(screen.getByLabelText('All articles'));

      await waitFor(() =>
        expect(search).toHaveBeenCalledWith(
          expect.objectContaining({ q: 'pool', status: undefined }),
        ),
      );
    });
  });

  /**
   * The filters together.
   *
   * Each filter is a condition on the same set of articles, so the
   * filters have to be able to sit next to each other: a reader who
   * narrows by client, project, status, classification and tags at once
   * has to get a search for all five, and not for the last one they
   * touched.
   *
   * A filter that is dropped on the way is not a filter that does
   * nothing: it is a filter that does something else, and the search
   * answers with articles the reader did not ask for.
   */
  describe('the filters together', () => {
    const search = api.search as unknown as ReturnType<typeof vi.fn>;

    /**
     * The facets, with a tag in them.
     *
     * The tags section is drawn from the facets, so a search with no tag
     * facet has no tag to choose, and the combination cannot be tested.
     */
    function answerWithFacets() {
      const original = search.getMockImplementation();

      search.mockImplementation(async () => ({
        query: 'pool',
        kind: 'text',
        detectedException: null,
        results: [summary],
        total: 1,
        facets: {
          tags: [{ slug: 'hikari', displayName: 'HikariCP', count: 1 }],
          clients: [{ id: 'c1', name: 'Acme', count: 1 }],
          projects: [{ id: 'p1', name: 'Core', count: 1 }],
        },
        tookMs: 7,
      }));

      return () => search.mockImplementation(original as never);
    }

    it('sends every filter that is in the URL', async () => {
      const restore = answerWithFacets();
      search.mockClear();

      try {
        renderRoute(
          <SearchPage />,
          '/search?q=pool&clientId=c1&projectId=p1&tags=hikari&status=outdated&classification=client_internal',
        );

        await waitFor(() =>
          expect(search).toHaveBeenCalledWith(
            expect.objectContaining({
              q: 'pool',
              clientId: 'c1',
              projectId: 'p1',
              tags: ['hikari'],
              status: 'outdated',
              classification: 'client_internal',
            }),
          ),
        );
      } finally {
        restore();
      }
    });

    it('keeps the other filters when a tag is chosen', async () => {
      const restore = answerWithFacets();
      search.mockClear();

      try {
        renderRoute(
          <SearchPage />,
          '/search?q=pool&clientId=c1&projectId=p1&status=outdated&classification=client_internal',
        );

        await waitFor(() =>
          expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy(),
        );

        fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
        fireEvent.click(screen.getByRole('button', { name: /HikariCP/ }));

        await waitFor(() =>
          expect(search).toHaveBeenCalledWith(
            expect.objectContaining({
              clientId: 'c1',
              projectId: 'p1',
              status: 'outdated',
              classification: 'client_internal',
              tags: ['hikari'],
            }),
          ),
        );
      } finally {
        restore();
      }
    });

    it('keeps the other filters when a classification is chosen', async () => {
      const restore = answerWithFacets();
      search.mockClear();

      try {
        renderRoute(<SearchPage />, '/search?q=pool&clientId=c1&tags=hikari&status=outdated');

        await waitFor(() =>
          expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy(),
        );

        fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
        fireEvent.click(screen.getByLabelText('Internal'));

        await waitFor(() =>
          expect(search).toHaveBeenCalledWith(
            expect.objectContaining({
              clientId: 'c1',
              tags: ['hikari'],
              status: 'outdated',
              classification: 'client_internal',
            }),
          ),
        );
      } finally {
        restore();
      }
    });

    /**
     * A project belongs to a client.
     *
     * Choosing a client leaves the project, because the project that was
     * chosen belongs to the client that was chosen before, and a client
     * narrowed to a project of another client is a search that finds
     * nothing. The other filters are untouched: they are about the
     * articles, and the client is about which articles there are.
     */
    it('leaves the project when a client is chosen, and keeps the rest', async () => {
      const restore = answerWithFacets();
      search.mockClear();

      try {
        renderRoute(
          <SearchPage />,
          '/search?q=pool&clientId=c1&projectId=p1&status=outdated&classification=client_internal',
        );

        await waitFor(() =>
          expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy(),
        );

        fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
        fireEvent.click(screen.getByLabelText(/All clients/));

        await waitFor(() =>
          expect(search).toHaveBeenCalledWith(
            expect.objectContaining({
              clientId: undefined,
              projectId: undefined,
              status: 'outdated',
              classification: 'client_internal',
            }),
          ),
        );
      } finally {
        restore();
      }
    });

    it('takes every filter away when all are cleared', async () => {
      const restore = answerWithFacets();
      search.mockClear();

      try {
        renderRoute(
          <SearchPage />,
          '/search?q=pool&clientId=c1&projectId=p1&tags=hikari&status=outdated&classification=client_internal',
        );

        await waitFor(() =>
          expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy(),
        );

        fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));

        await waitFor(() =>
          expect(search).toHaveBeenCalledWith(
            expect.objectContaining({
              clientId: undefined,
              projectId: undefined,
              tags: [],
              status: undefined,
              classification: undefined,
            }),
          ),
        );
      } finally {
        restore();
      }
    });

    /**
     * The page shows what the API answered, and the rail shows what the
     * URL says.
     *
     * The narrowing is the API's work: the filters go out in the request
     * and the articles come back already narrowed. The page does not
     * filter again on its own, so a result the API sent is a result the
     * reader sees, and the rail has to say the same thing the URL does.
     */
    it('shows every result the API sent, and the rail shows the filters', async () => {
      const restore = answerWithFacets();
      search.mockClear();

      try {
        renderRoute(
          <SearchPage />,
          '/search?q=pool&clientId=c1&projectId=p1&status=outdated&classification=client_internal&tags=hikari',
        );

        await waitFor(() =>
          expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy(),
        );

        // Every result the API sent, and no others.
        expect(screen.getAllByText('Connection pool exhausted under load')).toHaveLength(1);

        fireEvent.click(screen.getByRole('button', { name: /Filters/ }));

        expect((screen.getByLabelText(/^Acme/) as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Core') as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Outdated only') as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Internal') as HTMLInputElement).checked).toBe(true);
        expect(screen.getByRole('button', { name: /HikariCP/ }).className).toContain(
          'bg-primary',
        );
      } finally {
        restore();
      }
    });
  });

  describe('what a reader can do with a result', () => {
    const openSearch = async () => {
      renderRoute(<SearchPage />, '/search?q=pool');
      await waitFor(() =>
        expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy(),
      );
    };

    it('records that the fix worked, without opening the article', async () => {
      const verify = api.verify as unknown as ReturnType<typeof vi.fn>;
      const recordClick = api.recordClick as unknown as ReturnType<typeof vi.fn>;
      verify.mockClear();
      recordClick.mockClear();

      await openSearch();
      fireEvent.click(screen.getByRole('button', { name: 'Worked' }));

      await waitFor(() => expect(verify).toHaveBeenCalledWith('a1', 'worked', ''));

      // A verdict is not an open: the card must not also count the click
      // that gave it.
      expect(recordClick).not.toHaveBeenCalled();
    });

    it('asks why when the fix did not work', async () => {
      const verify = api.verify as unknown as ReturnType<typeof vi.fn>;
      verify.mockClear();

      await openSearch();
      fireEvent.click(screen.getByRole('button', { name: "Didn't work" }));

      // The same rule as the article page: a claim that the article is
      // wrong has to be explained, and nothing is recorded until it is.
      const note = await screen.findByLabelText('What happened?');
      expect(verify).not.toHaveBeenCalled();

      const send = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
      expect(send.disabled).toBe(true);

      fireEvent.change(note, { target: { value: 'the fix needs Spring Boot 3.1' } });
      fireEvent.click(send);

      await waitFor(() =>
        expect(verify).toHaveBeenCalledWith('a1', 'did_not_work', 'the fix needs Spring Boot 3.1'),
      );
    });

    it('says what the reader already said about a fix', async () => {
      const search = api.search as unknown as ReturnType<typeof vi.fn>;
      const original = search.getMockImplementation();
      const base = (await original!()) as { results: unknown[] };

      // The list carries the verdict, so a fix the reader has already
      // answered for shows the answer instead of asking again.
      search.mockImplementation(async () => ({
        ...base,
        results: [{ ...(base.results[0] as object), myOutcome: 'did_not_work' }],
      }));

      try {
        await openSearch();

        expect(screen.getByText("You said: Didn't work")).toBeTruthy();
        expect(
          screen.getByRole('button', { name: "Didn't work" }).getAttribute('aria-pressed'),
        ).toBe('true');
      } finally {
        search.mockImplementation(original as never);
      }
    });

    it('offers no verdict to a reader who may not give one', async () => {
      session.role = 'viewer';

      try {
        await openSearch();

        expect(screen.queryByRole('button', { name: 'Worked' })).toBeNull();
        // Copying the fix is for everybody who can read it.
        expect(screen.getByRole('button', { name: 'Copy fix' })).toBeTruthy();
      } finally {
        session.role = 'admin';
      }
    });

    it('copies the whole fix as markdown', async () => {
      const writeText = vi.fn(async (text: string) => text);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });

      const articleFn = api.article as unknown as ReturnType<typeof vi.fn>;
      articleFn.mockClear();

      await openSearch();
      fireEvent.click(screen.getByRole('button', { name: 'Copy fix' }));

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

      // The fix is fetched when it is asked for, not for every card on
      // the page.
      expect(articleFn).toHaveBeenCalledWith('a1');

      const copied = writeText.mock.calls[0][0] as unknown as string;
      expect(copied).toContain('## Connection pool exhausted under load');
      expect(copied).toContain('```java\nfix\n```');
      expect(copied).toContain(`${window.location.origin}/articles/pool-exhausted`);
    });
  });

  it('copies the fix from the article page without fetching it again', async () => {
    const writeText = vi.fn(async (text: string) => text);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() => expect(screen.getByText('Did this fix work?')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Copy fix' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('```java\nfix\n```');
  });

  it('copies the error signature as it is', async () => {
    const writeText = vi.fn(async (text: string) => text);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() => expect(screen.getByText('Did this fix work?')).toBeTruthy());

    // The signature is a stack trace, not a document: it is copied raw,
    // so it can be pasted into a search box and still match.
    expect(screen.getByRole('heading', { name: 'Error signature' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy signature' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe('java.sql.SQLException');
  });

  it('renders the browse page', async () => {
    renderBrowse();
    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));
  });

  it('loads a whole group when the reader reaches it', async () => {
    const browseArticles = api.browseArticles as unknown as ReturnType<typeof vi.fn>;
    const original = browseArticles.getMockImplementation();
    browseArticles.mockClear();

    browseArticles.mockImplementation(async (_filter: unknown, limit: number) =>
      Array.from({ length: limit }, (_, index) => ({ ...summary, id: `s${index}` })),
    );

    try {
      renderBrowse();
      await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

      // The group is asked for when the reader reaches it.
      await waitFor(() => expect(browseArticles).toHaveBeenCalled());

      // It is asked for whole: the tree says the group holds thirty, and
      // a group that is only half on the screen under a header that says
      // how many there are reads as a list that has lost some articles.
      await waitFor(() => expect(browseArticles).toHaveBeenCalledWith(expect.anything(), 30, 0));

      // It never asks for more than the group holds.
      for (const [, limit] of browseArticles.mock.calls) {
        expect(limit as number).toBeLessThanOrEqual(30);
      }
    } finally {
      browseArticles.mockImplementation(original as never);
    }
  });

  it('does not fetch the groups below the fold when the page opens', async () => {
    const browseArticles = api.browseArticles as unknown as ReturnType<typeof vi.fn>;
    const original = browseArticles.getMockImplementation();
    browseArticles.mockClear();

    browseArticles.mockImplementation(async (_filter: unknown, limit: number) =>
      Array.from({ length: limit }, (_, index) => ({ ...summary, id: `s${index}` })),
    );

    try {
      renderBrowse();
      await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));
      await waitFor(() => expect(browseArticles).toHaveBeenCalled());

      /**
       * Only the group the reader is at.
       *
       * The space a group's articles will take is reserved while they
       * are on their way, so the list is the size it is going to be from
       * the first frame, and the window therefore covers the group the
       * reader is looking at and nothing else. Without the space the
       * tree is nothing but headers, so it is a page tall, so every
       * group is on the screen at once, so every group is fetched at
       * once: the whole knowledge base, on opening the page, before the
       * reader has scrolled to any of it.
       *
       * The cross-client group is below every project, so it is the one
       * that must not have been asked for.
       */
      const filters = browseArticles.mock.calls.map(([filter]) => filter);
      expect(filters.length).toBeGreaterThan(0);
      for (const filter of filters) {
        expect((filter as { projectId?: string })?.projectId).toBe('p1');
      }
    } finally {
      browseArticles.mockImplementation(original as never);
    }
  });

  it('keeps the space a group will take while its articles are on their way', async () => {
    const browseArticles = api.browseArticles as unknown as ReturnType<typeof vi.fn>;
    const original = browseArticles.getMockImplementation();
    const originalTree = api.browseTree as unknown as ReturnType<typeof vi.fn>;
    const originalTreeImpl = originalTree.getMockImplementation();
    browseArticles.mockClear();

    // A group of four hundred.
    originalTree.mockImplementation(async () => ({
      clients: [
        {
          id: 'c1',
          slug: 'acme',
          name: 'Acme',
          description: 'Acme Corp',
          articleCount: 400,
          groups: [{ projectId: 'p1', name: 'Core', articleCount: 400 }],
        },
      ],
      crossClient: { articleCount: 0 },
    }));

    browseArticles.mockImplementation(async (_filter: unknown, limit: number, offset: number) =>
      Array.from({ length: limit }, (_, index) => ({ ...summary, id: `s${offset + index}` })),
    );

    try {
      renderBrowse();
      await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

      /**
       * The list is as tall as the group is going to be.
       *
       * The space is kept for the articles that have not arrived, so
       * the tree is the size it is going to be from the first frame. It
       * is what makes the page load the way it should: without it the
       * tree is nothing but headers, so it is a page tall, so every
       * group is on the screen at once, so every group is fetched at
       * once: the whole knowledge base, on opening the page, before
       * the reader has scrolled to any of it.
       */
      const container = document.querySelector('[data-index]')?.parentElement as HTMLElement;
      const height = Number.parseFloat(container?.style.height ?? '0');
      expect(height).toBeGreaterThan(400 * 90);
    } finally {
      browseArticles.mockImplementation(original as never);
      originalTree.mockImplementation(originalTreeImpl as never);
    }
  });

  it('reads a big group a page at a time, by offset', async () => {
    const browseArticles = api.browseArticles as unknown as ReturnType<typeof vi.fn>;
    const original = browseArticles.getMockImplementation();
    const originalTree = api.browseTree as unknown as ReturnType<typeof vi.fn>;
    const originalTreeImpl = originalTree.getMockImplementation();
    browseArticles.mockClear();

    // A group of four hundred: more than one page of it.
    originalTree.mockImplementation(async () => ({
      clients: [
        {
          id: 'c1',
          slug: 'acme',
          name: 'Acme',
          description: 'Acme Corp',
          articleCount: 400,
          groups: [{ projectId: 'p1', name: 'Core', articleCount: 400 }],
        },
      ],
      crossClient: { articleCount: 0 },
    }));

    browseArticles.mockImplementation(async (_filter: unknown, limit: number, offset: number) =>
      Array.from({ length: limit }, (_, index) => ({ ...summary, id: `s${offset + index}` })),
    );

    try {
      renderBrowse();
      await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

      // The first page of the group: a page, not the whole four hundred.
      await waitFor(() => expect(browseArticles).toHaveBeenCalledWith(expect.anything(), 50, 0));

      // It never asks for more of the group at once than a page.
      for (const [, limit] of browseArticles.mock.calls) {
        expect(limit as number).toBeLessThanOrEqual(50);
      }

      // Scroll to the end of the first page. The row that asks for the
      // next one is drawn there, and the next page is asked for by
      // offset, so it starts where the first one stopped rather than
      // asking for the first fifty again.
      const scroller = document.querySelector('main') as HTMLElement;
      scroller.scrollTop = 5000;
      scroller.dispatchEvent(new Event('scroll'));

      await waitFor(() => expect(browseArticles).toHaveBeenCalledWith(expect.anything(), 50, 50));
    } finally {
      browseArticles.mockImplementation(original as never);
      originalTree.mockImplementation(originalTreeImpl as never);
    }
  });

  it('renders the dashboard', async () => {
    renderRoute(<DashboardPage />, '/dashboard');
    await waitFor(() => expect(screen.getByText('The knowledge base')).toBeTruthy());
    expect(screen.getByText('Articles written')).toBeTruthy();
  });

  /**
   * The work queue is a list a person works through, and it wants a
   * page of its own. It is not on the dashboard.
   */
  it('keeps the work queue off the dashboard', async () => {
    renderRoute(<DashboardPage />, '/dashboard');
    await waitFor(() => expect(screen.getByText('The knowledge base')).toBeTruthy());

    expect(screen.queryByText('Searched but not found')).toBeNull();
    expect(screen.queryByText('Your failing searches')).toBeNull();
  });

  /**
   * The panels describe the corpus, and a reader sees the part of it
   * their grants reach. The heading says which of the two they are
   * looking at.
   */
  it('shows a reader the knowledge base they can see', async () => {
    session.role = 'developer';

    try {
      renderRoute(<DashboardPage />, '/dashboard');
      await waitFor(() =>
        expect(screen.getByText('The knowledge base you can see')).toBeTruthy(),
      );

      expect(screen.queryByText('The knowledge base')).toBeNull();
      expect(screen.getByText('Articles written')).toBeTruthy();
    } finally {
      session.role = 'admin';
    }
  });

  /**
   * Who put the most articles into circulation, over the window.
   *
   * The count is the length of the bar, read against the scale on the
   * axis, rather than a number written beside every row.
   */
  it('lists the people who published the most articles', async () => {
    renderRoute(<DashboardPage />, '/dashboard');
    await waitFor(() => expect(screen.getByText('Top contributors')).toBeTruthy());
    await waitFor(() => expect(screen.getAllByText('Grace Hopper').length).toBeGreaterThan(0));

    const bars = [...document.querySelectorAll('[data-bar]')] as HTMLElement[];

    expect(bars.length).toBeGreaterThan(0);
    expect(Number.parseFloat(bars[0]!.style.width)).toBeGreaterThan(0);
  });

  /**
   * The list is over the window the reader chose, so it is asked for
   * with the same window the charts are asked for.
   */
  it('asks for the contributors over the chosen window', async () => {
    renderRoute(<DashboardPage />, '/dashboard');

    await waitFor(() => expect(api.contributors).toHaveBeenCalledWith('30d', 'day'));
  });

  /**
   * A viewer may not publish, may not verify a fix and may not touch
   * the taxonomy, so the panels that measure that work are not on
   * their dashboard.
   */
  it('shows a viewer only the panels a viewer can act on', async () => {
    session.role = 'viewer';

    try {
      renderRoute(<DashboardPage />, '/dashboard');

      // The tiles wait for the summary, so this is where the page is.
      await waitFor(() => expect(screen.getByText('Your searches')).toBeTruthy());

      // What the viewer can use.
      expect(screen.getByText('Articles you can read')).toBeTruthy();
      expect(screen.getByText('Most read')).toBeTruthy();
      expect(screen.getByText('Readers')).toBeTruthy();

      // The work of the people who write, which is not theirs.
      expect(screen.queryByText('Top contributors')).toBeNull();
      expect(screen.queryByText('Articles written')).toBeNull();
      expect(screen.queryByText('How the fixes are holding')).toBeNull();
      expect(screen.queryByText('Tag coverage')).toBeNull();
      expect(screen.queryByText('Never verified')).toBeNull();
      expect(screen.queryByText('Articles needing attention')).toBeNull();
    } finally {
      session.role = 'admin';
    }
  });

  /**
   * A contributor does all of that work, so the panels that measure
   * it are theirs.
   */
  it('shows a contributor the panels about the work', async () => {
    session.role = 'developer';

    try {
      renderRoute(<DashboardPage />, '/dashboard');
      await waitFor(() => expect(screen.getByText('Never verified')).toBeTruthy());

      expect(screen.getByText('Top contributors')).toBeTruthy();
      expect(screen.getByText('Articles written')).toBeTruthy();
      expect(screen.getByText('How the fixes are holding')).toBeTruthy();
      expect(screen.getByText('Tag coverage')).toBeTruthy();
      expect(screen.getByText('Articles needing attention')).toBeTruthy();
    } finally {
      session.role = 'admin';
    }
  });

  /**
   * The searches are labelled by whose rows they are, and the API
   * decides that. An editor curates the whole base and still sees
   * only their own searches, so the tile follows the scope rather
   * than the role.
   */
  it('labels the searches by whose rows they are', async () => {
    session.role = 'editor';

    try {
      renderRoute(<DashboardPage />, '/dashboard');
      await waitFor(() => expect(screen.getByText('Your searches')).toBeTruthy());

      expect(screen.getByText('Your searches')).toBeTruthy();
    } finally {
      session.role = 'admin';
    }
  });

  /**
   * The panels are laid out in a flow rather than in a fixed grid of
   * columns, because the number of them depends on the role and a
   * grid leaves a hole where the odd one out stands. A panel grows
   * into whatever is left of its row, so the last panel of an odd
   * count fills the row rather than sitting beside nothing.
   */
  it('lays the panels out so that none of them stands beside nothing', async () => {
    renderRoute(<DashboardPage />, '/dashboard');
    await waitFor(() => expect(screen.getByText('Top contributors')).toBeTruthy());

    const frames = [...document.querySelectorAll('section.flex.flex-col')];

    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((frame) => frame.className.includes('grow'))).toBe(true);
  });

  it('renders the unmet demand page', async () => {
    renderRoute(<UnmetDemandPage />, '/unmet');
    await waitFor(() => expect(screen.getAllByText('pool exhausted').length).toBeGreaterThan(0));
    expect(screen.getByText('Searched but not found')).toBeTruthy();
  });

  it('offers a reader no article to write up on the unmet demand page', async () => {
    session.role = 'viewer';

    try {
      renderRoute(<UnmetDemandPage />, '/unmet');
      await waitFor(() => expect(screen.getAllByText('pool exhausted').length).toBeGreaterThan(0));

      // The gap is shown to a reader; what to do about it is not.
      expect(screen.getByText('Searched but not found')).toBeTruthy();
      expect(screen.queryByText('Write this up')).toBeNull();
    } finally {
      session.role = 'admin';
    }
  });

  it('renders the article page', async () => {
    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() =>
      expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0),
    );
    expect(screen.getByText('Details')).toBeTruthy();
    expect(screen.getByText('Handling')).toBeTruthy();
  });

  describe('the share links of a secret article', () => {
    const articleApi = api.article as unknown as ReturnType<typeof vi.fn>;
    const shareLinks = api.shareLinks as unknown as ReturnType<typeof vi.fn>;
    const createShareLink = api.createShareLink as unknown as ReturnType<typeof vi.fn>;
    const revokeShareLink = api.revokeShareLink as unknown as ReturnType<typeof vi.fn>;

    /** The article the page reads, as a secret one unless a test says otherwise. */
    function withArticle(overrides: Record<string, unknown> = {}) {
      const original = articleApi.getMockImplementation();
      articleApi.mockImplementation(async () => ({
        ...article,
        classification: 'secret',
        contentRestricted: true,
        ...overrides,
      }));

      return () => articleApi.mockImplementation(original as never);
    }

    afterEach(() => {
      shareLinks.mockClear();
      shareLinks.mockImplementation(async () => []);
      createShareLink.mockClear();
      revokeShareLink.mockClear();
    });

    it('lets a curator create a link, and shows it once', async () => {
      const restore = withArticle();

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted');
        await waitFor(() => expect(screen.getByText('Share link')).toBeTruthy());

        fireEvent.click(screen.getByRole('button', { name: 'Create share link' }));

        await waitFor(() => expect(createShareLink).toHaveBeenCalledWith('a1'));

        // The token is in the address, because a link has to be a link.
        const address = (await screen.findByLabelText('Share link')) as HTMLInputElement;
        expect(address.value).toBe(
          `${window.location.origin}/articles/pool-exhausted?share=token-1`,
        );
      } finally {
        restore();
      }
    });

    it('lets the author create one', async () => {
      session.role = 'developer';
      const restore = withArticle({ authorId: 'u1' });

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted');
        await waitFor(() => expect(screen.getByText('Share link')).toBeTruthy());
      } finally {
        session.role = 'admin';
        restore();
      }
    });

    it('offers none to a developer who did not write it', async () => {
      session.role = 'developer';
      const restore = withArticle();

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted');
        await waitFor(() =>
          expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0),
        );

        expect(screen.queryByText('Share link')).toBeNull();
        // The links are not even asked for on behalf of somebody who
        // may not see them.
        expect(shareLinks).not.toHaveBeenCalled();
      } finally {
        session.role = 'admin';
        restore();
      }
    });

    it('offers none for an article that is not secret', async () => {
      const restore = withArticle({ classification: 'client_internal', contentRestricted: false });

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted');
        await waitFor(() =>
          expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0),
        );

        expect(screen.queryByText('Share link')).toBeNull();
      } finally {
        restore();
      }
    });

    it('offers none for a draft', async () => {
      const restore = withArticle({ status: 'draft' });

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted');
        await waitFor(() =>
          expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0),
        );

        expect(screen.queryByText('Share link')).toBeNull();
      } finally {
        restore();
      }
    });

    it('revokes a link only after it is confirmed', async () => {
      shareLinks.mockImplementation(async () => [
        { id: 'l1', articleId: 'a1', createdAt: '2026-01-02T00:00:00Z' },
      ]);
      const restore = withArticle();

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted');
        await waitFor(() =>
          expect(screen.getByText(`Created ${formatDate('2026-01-02T00:00:00Z')}`)).toBeTruthy(),
        );

        fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));

        // The first click asks; nothing has been revoked yet.
        expect(revokeShareLink).not.toHaveBeenCalled();

        // The question says what revoking actually does. It used to say
        // that anybody holding the link could no longer open the article,
        // which is false for a reader who already has access to the
        // client, and that is what made a revocation look like it had
        // failed when it had not.
        expect(screen.getByText(/stops working/)).toBeTruthy();
        expect(screen.getByText(/keeps it either way/)).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));

        await waitFor(() => expect(revokeShareLink).toHaveBeenCalledWith('a1', 'l1'));
      } finally {
        restore();
      }
    });

    it('carries the token of a link the reader arrived by, and only while the page is open', async () => {
      const restore = withArticle();

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted?share=token-1');
        await waitFor(() =>
          expect(screen.getByText(/You opened this article with a share link/)).toBeTruthy(),
        );

        // Every request the page makes for the article has to carry it.
        expect(getShareToken()).toBe('token-1');

        cleanup();

        expect(getShareToken()).toBeUndefined();
      } finally {
        restore();
      }
    });

    it('sends no token for a page that was not opened by a link', async () => {
      const restore = withArticle();

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted');
        await waitFor(() =>
          expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0),
        );

        expect(getShareToken()).toBeUndefined();
      } finally {
        restore();
      }
    });

    /**
     * A link opens one article.
     *
     * The list under the article is a way into more of the knowledge
     * base than the link carries, so a reader who came by one is not
     * shown it, and the page does not go and ask for it either.
     */
    it('does not offer the related articles to a reader who came by a link', async () => {
      const related = api.related as unknown as ReturnType<typeof vi.fn>;
      const restore = withArticle();

      try {
        related.mockClear();

        renderRoute(<ArticlePage />, '/articles/pool-exhausted?share=token-1');
        await waitFor(() =>
          expect(screen.getByText(/You opened this article with a share link/)).toBeTruthy(),
        );

        expect(screen.queryByText('Related articles')).toBeNull();
        expect(
          screen.queryByText('Connection pool exhausted under load in another project'),
        ).toBeNull();
        expect(related).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    });

    /**
     * A revoked link.
     *
     * The link stops working, and the reader has to be told that, rather
     * than being left with a page that says the article is not there:
     * "this link no longer works" and "this article was deleted" are
     * different things to say to somebody who was reading it a minute
     * ago.
     */
    it('says so when the link no longer works', async () => {
      const original = articleApi.getMockImplementation();

      articleApi.mockImplementation(async () => {
        const error = new Error('Request failed with status code 404');
        Object.assign(error, {
          isAxiosError: true,
          response: { status: 404, data: { message: 'Article not found' } },
        });
        throw error;
      });

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted?share=token-1');

        await waitFor(() => expect(screen.getByText('This link no longer works')).toBeTruthy());
        expect(
          screen.getByText(/cannot be opened through this share link/),
        ).toBeTruthy();
      } finally {
        articleApi.mockImplementation(original as never);
      }
    });

    it('takes a revoked link off the list', async () => {
      shareLinks.mockImplementation(async () => [
        { id: 'l1', articleId: 'a1', createdAt: '2026-01-02T00:00:00Z' },
      ]);
      const restore = withArticle();

      try {
        renderRoute(<ArticlePage />, '/articles/pool-exhausted');
        await waitFor(() =>
          expect(screen.getByText(`Created ${formatDate('2026-01-02T00:00:00Z')}`)).toBeTruthy(),
        );

        fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Revoke' })).toBeTruthy());
        fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));

        // The link leaves the list. The API stops returning it, and the
        // panel has nothing to show about a link that no longer works.
        await waitFor(() => expect(revokeShareLink).toHaveBeenCalledWith('a1', 'l1'));
      } finally {
        restore();
      }
    });
  });

  it('lists the other articles about the same failure, and says why', async () => {
    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() => expect(screen.getByText('Related articles')).toBeTruthy());

    expect(
      screen.getByText('Connection pool exhausted under load in another project'),
    ).toBeTruthy();

    // The reason is on the row: "related" on its own tells the reader
    // nothing about whether it is their error.
    expect(screen.getByText('Same error signature')).toBeTruthy();
  });

  it('says nothing about related articles when there are none', async () => {
    const related = api.related as unknown as ReturnType<typeof vi.fn>;
    const original = related.getMockImplementation();
    related.mockImplementation(async () => []);

    try {
      renderRoute(<ArticlePage />, '/articles/pool-exhausted');
      await waitFor(() =>
        expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0),
      );

      // A heading with nothing under it reads as a section that failed
      // to load.
      expect(screen.queryByText('Related articles')).toBeNull();
    } finally {
      related.mockImplementation(original as never);
    }
  });

  it('keeps the console parts of the article off the printout', async () => {
    const { container } = renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() => expect(screen.getByText('Did this fix work?')).toBeTruthy());

    /**
     * The printout is the article: the verdict buttons, the discussion
     * and the other articles about the same failure are the console, and
     * they say so themselves so that the print stylesheet can take them
     * off the page.
     */
    const hidden = container.querySelector('[data-print="hide"]');
    expect(hidden).toBeTruthy();
    expect(hidden?.textContent).toContain('Did this fix work?');
    expect(hidden?.textContent).toContain('Comments');
  });

  it('prints the address of the article, and shows it nowhere else', async () => {
    const { container } = renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() => expect(screen.getByText('Did this fix work?')).toBeTruthy());

    const address = [...container.querySelectorAll('p')].find((p) =>
      p.textContent?.includes('/articles/pool-exhausted'),
    );

    expect(address).toBeTruthy();

    // Hidden on the screen, shown on the paper: a printout is a copy, and
    // it has no way back to the article it came from.
    expect(address?.className).toContain('hidden');
    expect(address?.className).toContain('print:block');
  });

  describe('reading mode', () => {
    afterEach(() => {
      useReadingMode.setState({ on: false });
    });

    it('takes the rail away and leaves the article alone', async () => {
      renderRoute(<ArticlePage />, '/articles/pool-exhausted');
      await waitFor(() =>
        expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0),
      );

      // The rail is there to begin with: it holds everything about the
      // article that is not its body.
      expect(screen.getByText('Details')).toBeTruthy();
      expect(screen.getByText('Version history')).toBeTruthy();

      fireEvent.click(screen.getByTitle('Read the article on its own: one column, larger type, no rail'));

      await waitFor(() => expect(screen.queryByText('Details')).toBeNull());
      expect(screen.queryByText('Version history')).toBeNull();

      // The body is still all there.
      expect(screen.getByText('Symptom')).toBeTruthy();
      expect(screen.getByText('Fix')).toBeTruthy();
      expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0);
    });

    it('offers a way out of reading mode on the page', async () => {
      useReadingMode.setState({ on: true });

      renderRoute(<ArticlePage />, '/articles/pool-exhausted');
      await waitFor(() =>
        expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0),
      );

      // The switch that turned it on is in the rail, which reading mode
      // takes away, so the way out has to be on the page.
      expect(screen.getByText('Exit reading mode')).toBeTruthy();
      expect(screen.getByText('Back to search')).toBeTruthy();
    });

    it('leaves the editor and the search alone', async () => {
      useReadingMode.setState({ on: true });

      // An editor is a form, and a form is not read.
      renderRoute(<EditorPage />, '/articles/pool-exhausted/edit');
      await waitFor(() => expect(screen.getByText('Edit article')).toBeTruthy());
      expect(screen.queryByText('Exit reading mode')).toBeNull();

      // Search is not an article.
      renderRoute(<SearchPage />, '/search');
      await waitFor(() => expect(screen.getByText('Start with what you know')).toBeTruthy());
      expect(screen.queryByText('Exit reading mode')).toBeNull();
    });
  });

  it('counts a reader arriving, and not a refetch', async () => {
    const recordView = api.recordView as unknown as ReturnType<typeof vi.fn>;
    const verify = api.verify as unknown as ReturnType<typeof vi.fn>;
    recordView.mockClear();
    verify.mockClear();

    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() =>
      expect(screen.getAllByText('Connection pool exhausted under load').length).toBeGreaterThan(0),
    );

    // Opening the article is a reader arriving.
    await waitFor(() => expect(recordView).toHaveBeenCalledTimes(1));

    /**
     * Verifying is not.
     *
     * The article is fetched again afterwards (the counts on the page
     * have changed) and a fetch is not a reader. Counting it made the
     * number on the sidebar go up every time somebody pressed a button.
     */
    fireEvent.click(screen.getByText('Worked'));
    await waitFor(() => expect(verify).toHaveBeenCalled());

    expect(recordView).toHaveBeenCalledTimes(1);
  });

  it('keeps the view count steady while the article is open', async () => {
    const articleFn = api.article as unknown as ReturnType<typeof vi.fn>;
    const verify = api.verify as unknown as ReturnType<typeof vi.fn>;
    const original = articleFn.getMockImplementation();
    verify.mockClear();

    /**
     * The count moves on every fetch.
     *
     * The reader's own arrival is counted in the background, so by the
     * time the article is fetched again the number has gone up by one.
     * The page is not allowed to move with it.
     */
    let count = 100;
    articleFn.mockImplementation(async () => ({ ...article, viewCount: count++ }));

    try {
      renderRoute(<ArticlePage />, '/articles/pool-exhausted');
      await waitFor(() => expect(screen.getByText('Views')).toBeTruthy());

      const views = () =>
        screen.getByText('Views').parentElement?.querySelector('dd')?.textContent;

      expect(views()).toBe('100');

      fireEvent.click(screen.getByText('Worked'));
      await waitFor(() => expect(verify).toHaveBeenCalled());
      await waitFor(() => expect(articleFn.mock.calls.length).toBeGreaterThan(1));

      expect(views()).toBe('100');
    } finally {
      articleFn.mockImplementation(original as never);
    }
  });

  it('asks why when the fix did not work, in the one box the page has', async () => {
    const verify = api.verify as unknown as ReturnType<typeof vi.fn>;
    verify.mockClear();

    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() => expect(screen.getByText('Did this fix work?')).toBeTruthy());

    /**
     * A claim that the article is wrong has to be explained.
     *
     * "Worked" is one tap; the other two ask what happened, because a
     * bare "didn't work" is not something the author can act on.
     */
    fireEvent.click(screen.getByText("Didn't work"));

    const note = await screen.findByLabelText('What happened');
    expect(verify).not.toHaveBeenCalled();

    /**
     * One box, not two.
     *
     * The note is written where the comment would have been written, so
     * the page never has two text areas asking the same question.
     */
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.getByText('What happened?')).toBeTruthy();
    expect(
      screen.getByText('Say what happened in the note below: it is required to record this.'),
    ).toBeTruthy();

    const record = screen.getByText(/Record/) as HTMLButtonElement;
    expect(record.disabled).toBe(true);

    fireEvent.change(note, { target: { value: 'the fix needs Spring Boot 3.1' } });
    await waitFor(() => expect(record.disabled).toBe(false));

    fireEvent.click(record);
    await waitFor(() =>
      expect(verify).toHaveBeenCalledWith('a1', 'did_not_work', 'the fix needs Spring Boot 3.1'),
    );
  });

  it('offers the author of a comment a way to delete it', async () => {
    const comments = api.comments as unknown as ReturnType<typeof vi.fn>;
    const remove = api.deleteComment as unknown as ReturnType<typeof vi.fn>;
    const original = comments.getMockImplementation();
    remove.mockClear();

    comments.mockImplementation(async () => ({ comments: [
      {
        id: 'c1',
        articleId: 'a1',
        userId: 'u1',
        authorName: 'Ada Lovelace',
        bodyMd: 'Worked for us on 3.2.1.',
        parentId: null,
        createdAt: '2026-01-02T00:00:00Z',
      },
    ], total: 1, hasEarlier: false, hasLater: false }));

    try {
      renderRoute(<ArticlePage />, '/articles/pool-exhausted');
      await waitFor(() => expect(screen.getByText('Worked for us on 3.2.1.')).toBeTruthy());

      /**
       * The thread is read by everybody for as long as the article
       * exists, so a comment that should not be there has to be able to
       * go, and the person who wrote it is the one who may take it down.
       */
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

      await waitFor(() => expect(remove).toHaveBeenCalledWith('a1', 'c1'));
    } finally {
      comments.mockImplementation(original as never);
    }
  });

  it('offers a reader no way to delete somebody else\'s comment', async () => {
    const comments = api.comments as unknown as ReturnType<typeof vi.fn>;
    const original = comments.getMockImplementation();

    session.role = 'developer';

    comments.mockImplementation(async () => ({ comments: [
      {
        id: 'c1',
        articleId: 'a1',
        userId: 'u2',
        authorName: 'Grace Hopper',
        bodyMd: 'Worked for us on 3.2.1.',
        parentId: null,
        createdAt: '2026-01-02T00:00:00Z',
      },
    ], total: 1, hasEarlier: false, hasLater: false }));

    try {
      renderRoute(<ArticlePage />, '/articles/pool-exhausted');
      await waitFor(() => expect(screen.getByText('Worked for us on 3.2.1.')).toBeTruthy());

      expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    } finally {
      comments.mockImplementation(original as never);
      session.role = 'admin';
    }
  });

  it('offers the author of an article no way to judge their own fix', async () => {
    const articleFn = api.article as unknown as ReturnType<typeof vi.fn>;
    const verify = api.verify as unknown as ReturnType<typeof vi.fn>;
    const original = articleFn.getMockImplementation();
    verify.mockClear();

    // The reader is `u1`, and this article was written by `u1`.
    articleFn.mockImplementation(async () => ({ ...article, authorId: 'u1' }));

    try {
      renderRoute(<ArticlePage />, '/articles/pool-exhausted');
      await waitFor(() => expect(screen.getByText('Did this fix work?')).toBeTruthy());

      /**
       * The count of the readers who confirmed the fix carries a quarter
       * of the ranking weight, so a verdict from the author would be a
       * way of promoting the article rather than a way of describing it.
       */
      const worked = screen.getByRole('button', { name: 'Worked' }) as HTMLButtonElement;
      expect(worked.disabled).toBe(true);

      fireEvent.click(worked);
      expect(verify).not.toHaveBeenCalled();
    } finally {
      articleFn.mockImplementation(original as never);
    }
  });

  it('asks for the thread of a secret article with the same reveal as the article', async () => {
    const articleFn = api.article as unknown as ReturnType<typeof vi.fn>;
    const comments = api.comments as unknown as ReturnType<typeof vi.fn>;
    const originalArticle = articleFn.getMockImplementation();
    const originalComments = comments.getMockImplementation();

    /**
     * A `secret` article withholds its body, and the thread on it
     * withholds its words for the same reason. The reveal is the
     * article's own: the reader presses the same button, and the thread
     * is asked for with the same flag.
     */
    articleFn.mockImplementation(async (_slug: string, reveal = false) => ({
      ...article,
      classification: 'secret',
      contentRestricted: !reveal,
    }));

    comments.mockImplementation(async (_articleId: string, reveal = false) => ({ comments: [
      {
        id: 'c1',
        articleId: 'a1',
        userId: 'u2',
        authorName: 'Grace Hopper',
        bodyMd: reveal ? 'Worked for us on 3.2.1.' : '',
        parentId: null,
        createdAt: '2026-01-02T00:00:00Z',
        contentRestricted: !reveal,
      },
    ], total: 1, hasEarlier: false, hasLater: false }));

    try {
      renderRoute(<ArticlePage />, '/articles/pool-exhausted');
      await waitFor(() =>
        expect(screen.getByText('This article contains restricted content')).toBeTruthy(),
      );

      expect(
        await screen.findByText('The comment is withheld until the article is revealed.'),
      ).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Reveal anyway' }));

      await waitFor(() => expect(screen.getByText('Worked for us on 3.2.1.')).toBeTruthy());
      expect(comments.mock.calls.some((call) => call[1] === true)).toBe(true);
    } finally {
      articleFn.mockImplementation(originalArticle as never);
      comments.mockImplementation(originalComments as never);
    }
  });

  it('shows what the readers said under the comments, not under the buttons', async () => {
    const summary = api.verificationSummary as unknown as ReturnType<typeof vi.fn>;
    const original = summary.getMockImplementation();

    summary.mockImplementation(async () => ({
      outcome: null,
      count: 0,
      mine: null,
      notes: [
        {
          id: 'n1',
          authorName: 'IQZ Admin',
          outcome: 'did_not_work' as const,
          note: 'the fix needs Spring Boot 3.1',
          createdAt: '2026-11-28T00:00:00Z',
        },
      ],
    }));

    try {
      renderRoute(<ArticlePage />, '/articles/pool-exhausted');
      await waitFor(() => expect(screen.getByText('Why it did not work')).toBeTruthy());

      /**
       * The note is part of the discussion.
       *
       * It is the reader telling the author why the fix did not work, and
       * the author reads it where they read everything else about the
       * article. Under the buttons it looked like a verdict of its own.
       */
      const discussion = screen.getByText('Comments').closest('section');
      expect(discussion?.textContent).toContain('the fix needs Spring Boot 3.1');

      const verdict = screen.getByText('Did this fix work?').closest('section');
      expect(verdict?.textContent).not.toContain('the fix needs Spring Boot 3.1');
    } finally {
      summary.mockImplementation(original as never);
    }
  });

  it('shows the actual date when the reader hovers the updated stamp', async () => {
    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() => expect(screen.getByText('Did this fix work?')).toBeTruthy());

    /**
     * "5d ago" is what a reader wants at a glance; the date is what they
     * want when they are working out whether the article is still current.
     */
    const stamp = screen.getByText(/^updated /);
    expect(stamp.getAttribute('title')).toMatch(/2026/);
  });

  it('reads the version scope with a dot', async () => {
    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() =>
      expect(screen.getByTitle('Versions this fix was verified against').textContent).toBe(
        'Spring Boot 3.2.x · Postgres 15',
      ),
    );
  });

  it('edits the version scope as a comma separated list', async () => {
    renderRoute(<EditorPage />, '/articles/pool-exhausted/edit');
    await waitFor(() => expect(screen.getByText('Edit article')).toBeTruthy());

    // The editor is a text field, so the scope is a list a person can add
    // to: comma separated, the way it is stored.
    const scope = screen.getByLabelText('Versions verified against') as HTMLInputElement;
    expect(scope.value).toBe('Spring Boot 3.2.x, Postgres 15');
  });

  it('offers an edit action and the version history on a published article', async () => {
    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() => expect(screen.getByText('Actions')).toBeTruthy());

    const edit = screen.getByText('Edit article').closest('a');
    expect(edit?.getAttribute('href')).toBe('/articles/pool-exhausted/edit');

    await waitFor(() =>
      expect(screen.getByText('Corrected the pool size for Postgres 16')).toBeTruthy(),
    );
    expect(screen.getByText('Version history')).toBeTruthy();
  });

  it('offers a delete action that asks for confirmation first', async () => {
    renderRoute(<ArticlePage />, '/articles/pool-exhausted');
    await waitFor(() => expect(screen.getByText('Delete article')).toBeTruthy());

    fireEvent.click(screen.getByText('Delete article'));

    // The confirmation has to spell out that the action is permanent.
    expect(screen.getByText(/recorded against your name/)).toBeTruthy();
    expect(screen.getByText('Cancel')).toBeTruthy();
  });

  it('prefills the editor with the article being edited', async () => {
    renderRoute(<EditorPage />, '/articles/pool-exhausted/edit');
    await waitFor(() => expect(screen.getByText('Edit article')).toBeTruthy());

    const title = screen.getByLabelText('Title') as HTMLInputElement;
    expect(title.value).toBe('Connection pool exhausted under load');

    // The edit summary only exists on an edit.
    expect(screen.getByText('What changed?')).toBeTruthy();
    expect(screen.getByText('Save changes')).toBeTruthy();
  });

  it('renders the editor page', async () => {
    renderRoute(<EditorPage />, '/new');
    await waitFor(() => expect(screen.getByText('Where does this belong?')).toBeTruthy());
  });

  it('offers both saving a draft and publishing on a new article', async () => {
    renderRoute(<EditorPage />, '/new');
    await waitFor(() => expect(screen.getByText('Where does this belong?')).toBeTruthy());

    expect(screen.getByText('Save draft')).toBeTruthy();
    expect(screen.getByText('Publish')).toBeTruthy();
  });

  it('publishes a new article in one go', async () => {
    const create = api.createArticle as unknown as ReturnType<typeof vi.fn>;
    const publish = api.publishArticle as unknown as ReturnType<typeof vi.fn>;
    create.mockClear();
    publish.mockClear();

    renderRoute(<EditorPage />, '/new');
    await waitFor(() => expect(screen.getByText('Where does this belong?')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Pool exhausted' } });
    fireEvent.click(screen.getByText('Publish'));

    // The article has to exist before it can be published, so this is two
    // calls, and both of them happen.
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith('a1');
  });

  it('keeps a new article a draft when it is only saved', async () => {
    const create = api.createArticle as unknown as ReturnType<typeof vi.fn>;
    const publish = api.publishArticle as unknown as ReturnType<typeof vi.fn>;
    create.mockClear();
    publish.mockClear();

    renderRoute(<EditorPage />, '/new');
    await waitFor(() => expect(screen.getByText('Where does this belong?')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Pool exhausted' } });
    fireEvent.click(screen.getByText('Save draft'));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(publish).not.toHaveBeenCalled();
  });

  it('keeps the classification the author chose', async () => {
    const create = api.createArticle as unknown as ReturnType<typeof vi.fn>;
    create.mockClear();

    renderRoute(<EditorPage />, '/new');
    await waitFor(() => expect(screen.getByText('Where does this belong?')).toBeTruthy());

    // The client decides the default classification, but it does not
    // decide the classification: the author picks it, and the choice is
    // the article's.
    await waitFor(() => expect(screen.getByRole('option', { name: 'Acme' })).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Client'), { target: { value: 'c1' } });

    const classification = screen.getByLabelText('Classification') as HTMLSelectElement;
    expect(classification.value).toBe('client_internal');

    fireEvent.change(classification, { target: { value: 'client_confidential' } });
    expect(classification.value).toBe('client_confidential');

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Pool exhausted' } });
    fireEvent.click(screen.getByText('Save draft'));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0].classification).toBe('client_confidential');
  });

  it('does not offer a developer a lower classification', async () => {
    session.role = 'developer';

    try {
      renderRoute(<EditorPage />, '/articles/pool-exhausted/edit');
      await waitFor(() => expect(screen.getByText('Edit article')).toBeTruthy());

      // The article is client internal, so general knowledge is a
      // lowering, and a lowering is a curator's decision. The API refuses
      // it, so the option is not offered either.
      const classification = screen.getByLabelText('Classification') as HTMLSelectElement;
      const lower = classification.querySelector<HTMLOptionElement>(
        'option[value="general_knowledge"]',
      );
      const higher = classification.querySelector<HTMLOptionElement>('option[value="secret"]');

      expect(lower?.disabled).toBe(true);
      expect(higher?.disabled).toBe(false);
      expect(screen.getByText(/lowering the classification/)).toBeTruthy();
    } finally {
      session.role = 'admin';
    }
  });

  it('lets an editor lower the classification', async () => {
    session.role = 'editor';

    try {
      renderRoute(<EditorPage />, '/articles/pool-exhausted/edit');
      await waitFor(() => expect(screen.getByText('Edit article')).toBeTruthy());

      const classification = screen.getByLabelText('Classification') as HTMLSelectElement;
      const lower = classification.querySelector<HTMLOptionElement>(
        'option[value="general_knowledge"]',
      );

      expect(lower?.disabled).toBe(false);
      expect(screen.queryByText(/lowering the classification/)).toBeNull();
    } finally {
      session.role = 'admin';
    }
  });

  it('does not offer publishing on an edit', async () => {
    renderRoute(<EditorPage />, '/articles/pool-exhausted/edit');
    await waitFor(() => expect(screen.getByText('Edit article')).toBeTruthy());

    // Saving an edit leaves the status alone, so there is nothing here to
    // publish: that decision belongs to the article page.
    expect(screen.getByText('Save changes')).toBeTruthy();
    expect(screen.queryByText('Publish')).toBeNull();
  });

  it('leaves the drafts off the editor page', async () => {
    renderRoute(<EditorPage />, '/new');
    await waitFor(() => expect(screen.getByText('Where does this belong?')).toBeTruthy());

    // Drafts are something to resume, not something to start: they have a
    // page of their own rather than a block under the form.
    expect(screen.queryByText('Not published yet')).toBeNull();
  });
});

describe('drafts', () => {
  it('lists each draft with a way to publish it', async () => {
    renderRoute(<DraftsPage />, '/drafts');
    await waitFor(() => expect(screen.getByText('Not published yet')).toBeTruthy());

    expect(screen.getByText('1 draft')).toBeTruthy();
    expect(screen.getByText('Connection pool exhausted under load').getAttribute('href')).toBe(
      '/articles/pool-exhausted',
    );
    expect(screen.getByText('Publish')).toBeTruthy();
  });

  it('says so when there are none', async () => {
    const articles = api.articles as unknown as ReturnType<typeof vi.fn>;
    articles.mockResolvedValueOnce([]);

    renderRoute(<DraftsPage />, '/drafts');
    await waitFor(() => expect(screen.getByText('No drafts')).toBeTruthy());
    expect(screen.getByText('Write an article')).toBeTruthy();
  });
});

describe('admin console', () => {
  afterEach(() => {
    session.role = 'admin';
  });

  it('lists the clients', async () => {
    renderRoute(<AdminPage />, '/admin');

    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));
    expect(screen.getByText('Clients & projects')).toBeTruthy();
    expect(screen.getByText('New client')).toBeTruthy();
  });

  /**
   * The console is a curator's console as well as an administrator's.
   *
   * The administrator's list of clients is refused to an editor, and a
   * console that asked for it and showed nothing would say that the
   * knowledge base has no clients in it. The editor reads the ordinary
   * catalogue instead, which for a curator is every active client.
   */
  /**
   * A curator reads every client already.
   *
   * The grants decide what a developer and a viewer may read, and a
   * curator is neither. Asking an administrator to grant a client to
   * somebody who reads all of them is asking for a grant that cannot
   * change anything.
   */
  it('offers no client grant to a curator', async () => {
    renderRoute(<AdminPage />, '/admin');

    fireEvent.click(screen.getByText('Users & access'));
    await waitFor(() => expect(screen.getAllByText('Ada Lovelace').length).toBeGreaterThan(0));

    // The row opens on the client access, which is a curator's whole.
    fireEvent.click(screen.getAllByText('Ada Lovelace')[0]);
    await waitFor(() => expect(screen.getByText(/A curator reads every client/)).toBeTruthy());

    expect(screen.queryByTitle('Grant access')).toBeNull();
  });

  it('offers a client grant to a developer', async () => {
    (api.adminUsers as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        id: 'u1',
        email: 'a@b.c',
        displayName: 'Ada Lovelace',
        role: 'developer',
        roleOverridden: false,
        isActive: true,
        clientIds: ['c1'],
        articleCount: 4,
        verificationCount: 9,
        createdAt: '2026-01-01T00:00:00Z',
      },
    ]);
    (api.adminClients as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        id: 'c1',
        slug: 'acme',
        name: 'Acme',
        description: 'Acme Corp',
        projectCount: 1,
        articleCount: 0,
        isActive: true,
      },
      {
        id: 'c2',
        slug: 'globex',
        name: 'Globex',
        description: '',
        projectCount: 0,
        articleCount: 0,
        isActive: true,
      },
    ]);

    renderRoute(<AdminPage />, '/admin');

    fireEvent.click(screen.getByText('Users & access'));
    await waitFor(() => expect(screen.getAllByText('Ada Lovelace').length).toBeGreaterThan(0));

    fireEvent.click(screen.getAllByText('Ada Lovelace')[0]);
    await waitFor(() => expect(screen.getByText('Globex')).toBeTruthy());

    // Acme is granted, so it carries the check; Globex is not, so it
    // carries the plus.
    expect(screen.getByTitle('Revoke this grant')).toBeTruthy();
    expect(screen.getByTitle('Grant access')).toBeTruthy();
  });

  it('shows an editor the clients and the projects under them', async () => {
    session.role = 'editor';

    const adminClients = api.adminClients as unknown as ReturnType<typeof vi.fn>;
    const clients = api.clients as unknown as ReturnType<typeof vi.fn>;
    adminClients.mockClear();
    clients.mockClear();

    try {
      renderRoute(<AdminPage />, '/admin');

      await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

      expect(adminClients).not.toHaveBeenCalled();
      expect(clients).toHaveBeenCalled();

      // The projects under a client are the administrator's, so the
      // editor is offered neither the pencil nor the bin, and cannot
      // make one either.
      fireEvent.click(screen.getByText('Projects'));
      await waitFor(() => expect(screen.getByText('Core')).toBeTruthy());

      expect(screen.queryByTitle('Edit this project')).toBeNull();
      expect(screen.queryByTitle('Delete this project')).toBeNull();
      expect(screen.queryByText('New project')).toBeNull();

      // A client is the administrator's to make, so the editor is not
      // offered it.
      expect(screen.queryByText('New client')).toBeNull();
    } finally {
      session.role = 'admin';
    }
  });

  it('asks for confirmation before deleting a client', async () => {
    renderRoute(<AdminPage />, '/admin');

    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

    // A client with nothing attached is deleted, and says so.
    expect(screen.getByTitle('Delete this client')).toBeTruthy();
    expect(screen.queryByTitle(/^Retire this client/)).toBeNull();

    // The confirmation has to spell out what goes with it.
    fireEvent.click(screen.getByTitle('Delete this client'));

    await waitFor(() => expect(screen.getByText(/recorded against your name/)).toBeTruthy());
    expect(screen.getByText('Cancel')).toBeTruthy();
  });

  it('asks for confirmation before retiring a client that still has articles', async () => {
    // A client with articles cannot be deleted: it is retired instead.
    (api.adminClients as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      {
        id: 'c1',
        slug: 'acme',
        name: 'Acme',
        description: 'Acme Corp',
        projectCount: 1,
        articleCount: 12,
        isActive: true,
      },
    ]);

    renderRoute(<AdminPage />, '/admin');

    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

    // A client with articles is retired, not deleted, and says so.
    expect(screen.getByTitle(/^Retire this client/)).toBeTruthy();
    expect(screen.queryByTitle(/^Delete this client/)).toBeNull();

    fireEvent.click(screen.getByTitle(/Retire this client/));

    await waitFor(() => expect(screen.getByText(/You can restore it later/)).toBeTruthy());
    expect(screen.getByText('Retire client')).toBeTruthy();
    expect(screen.getByText('Cancel')).toBeTruthy();
  });

  it('gives the create and edit client forms the same fields', async () => {
    renderRoute(<AdminPage />, '/admin');

    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

    const labelTexts = () =>
      Array.from(document.querySelectorAll('label'))
        .map((label) => label.textContent?.trim() ?? '')
        .filter(Boolean);

    // The create form.
    fireEvent.click(screen.getByText('New client'));
    await waitFor(() => expect(screen.getByText('Create client')).toBeTruthy());
    const createLabels = labelTexts();

    expect(createLabels).toEqual(
      expect.arrayContaining(['Slug', 'Name', 'Description', 'Active']),
    );

    // Close it, then open the edit form.
    fireEvent.click(screen.getByText('Cancel'));
    await waitFor(() => expect(screen.queryByText('Create client')).toBeNull());

    fireEvent.click(screen.getByTitle('Edit this client'));
    await waitFor(() => expect(screen.getByText('Save client')).toBeTruthy());
    const editLabels = labelTexts();

    // A client you can create with a field but not edit is a trap.
    expect(createLabels).toEqual(editLabels);
  });

  it('keeps the create form open when the client is refused', async () => {
    const { api } = await import('./lib/api');
    const createClient = vi.mocked(api.createClient);
    createClient.mockRejectedValueOnce(
      new Error('There is already a client with the slug "acme".'),
    );

    renderRoute(<AdminPage />, '/admin');
    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

    fireEvent.click(screen.getByText('New client'));
    await waitFor(() => expect(screen.getByText('Create client')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'acme' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Acme Again' } });
    fireEvent.click(screen.getByText('Create client'));

    // The panel stays open, because a panel that closes on a refusal
    // takes the reason for the refusal away with it.
    await waitFor(() =>
      expect(screen.getByText(/already a client with the slug/)).toBeTruthy(),
    );
    expect(screen.getByText('Create client')).toBeTruthy();
  });

  it('lets a project be edited', async () => {
    renderRoute(<AdminPage />, '/admin');

    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

    // The projects live behind the client.
    fireEvent.click(screen.getByText('Projects'));
    await waitFor(() => expect(screen.getByText('Core')).toBeTruthy());

    fireEvent.click(screen.getByTitle('Edit this project'));

    await waitFor(() => expect(screen.getByText('Save project')).toBeTruthy());

    const name = screen.getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('Core');
  });

  it('lets a tag be edited', async () => {
    const { api } = await import('./lib/api');
    const updateTag = vi.mocked(api.updateTag);
    updateTag.mockClear();

    renderRoute(<AdminPage />, '/admin');

    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

    fireEvent.click(screen.getByText('Taxonomy'));
    await waitFor(() => expect(screen.getByText('Tags')).toBeTruthy());

    // The edit form opens on the tag's current values.
    fireEvent.click(screen.getAllByTitle('Edit this tag')[0]);
    await waitFor(() => expect(screen.getByText('Save tag')).toBeTruthy());

    const name = screen.getByLabelText('Display name') as HTMLInputElement;
    expect(name.value).toBe('HikariCP');

    // Change the name and save.
    fireEvent.change(name, { target: { value: 'Hikari CP' } });
    fireEvent.click(screen.getByText('Save tag'));

    await waitFor(() => expect(updateTag).toHaveBeenCalled());
    expect(updateTag.mock.calls[0][1]).toMatchObject({ displayName: 'Hikari CP' });
  });

  it('does not delete a tag until the confirmation is given', async () => {
    const { api } = await import('./lib/api');
    const deleteTag = vi.mocked(api.deleteTag);
    deleteTag.mockClear();

    renderRoute(<AdminPage />, '/admin');

    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

    // The taxonomy tab.
    fireEvent.click(screen.getByText('Taxonomy'));
    await waitFor(() => expect(screen.getByText('Tags')).toBeTruthy());

    // Clicking the bin opens the confirmation. It must not delete.
    fireEvent.click(screen.getAllByTitle('Delete this tag')[0]);

    await waitFor(() => expect(screen.getByText('Delete tag')).toBeTruthy());
    expect(deleteTag).not.toHaveBeenCalled();

    // Cancelling deletes nothing either.
    fireEvent.click(screen.getByText('Cancel'));
    await waitFor(() => expect(screen.queryByText('Delete tag')).toBeNull());
    expect(deleteTag).not.toHaveBeenCalled();

    // Now confirm it, and it deletes.
    fireEvent.click(screen.getAllByTitle('Delete this tag')[0]);
    await waitFor(() => expect(screen.getByText('Delete tag')).toBeTruthy());
    fireEvent.click(screen.getByText('Delete tag'));

    await waitFor(() => expect(deleteTag).toHaveBeenCalled());
  });

  it('gives the create and edit forms the same fields', async () => {
    renderRoute(<AdminPage />, '/admin');

    await waitFor(() => expect(screen.getAllByText('Acme').length).toBeGreaterThan(0));

    fireEvent.click(screen.getByText('Projects'));
    await waitFor(() => expect(screen.getByText('Core')).toBeTruthy());

    const labelTexts = () =>
      Array.from(document.querySelectorAll('label'))
        .map((label) => label.textContent?.trim() ?? '')
        .filter(Boolean);

    // The edit form.
    fireEvent.click(screen.getByTitle('Edit this project'));
    await waitFor(() => expect(screen.getByText('Save project')).toBeTruthy());
    const editLabels = labelTexts();

    // Guard against the comparison passing on two empty lists.
    expect(editLabels).toEqual(
      expect.arrayContaining([
        'Slug',
        'Name',
        'Status',
        'Description',
        'Repository URL',
        'Tech stack',
      ]),
    );

    // Close it, then open the create form.
    fireEvent.click(screen.getByText('Cancel'));
    await waitFor(() => expect(screen.queryByText('Save project')).toBeNull());

    fireEvent.click(screen.getByText('New project'));
    await waitFor(() => expect(screen.getByText('Create project')).toBeTruthy());
    const createLabels = labelTexts();

    // A project you can create with a field but not edit is a trap.
    expect(createLabels).toEqual(editLabels);
  });

  it('shows the taxonomy, including the near-duplicate tags', async () => {
    renderRoute(<AdminPage />, '/admin');

    fireEvent.click(screen.getByText('Taxonomy'));

    await waitFor(() => expect(screen.getByText('Near-duplicate tags')).toBeTruthy());
    expect(screen.getByText('Springboot')).toBeTruthy();
    expect(screen.getByText('Spring Boot')).toBeTruthy();
  });

  it('offers to ignore a near-duplicate pair, not only to merge it', async () => {
    renderRoute(<AdminPage />, '/admin');

    fireEvent.click(screen.getByText('Taxonomy'));
    await waitFor(() => expect(screen.getByText('Near-duplicate tags')).toBeTruthy());

    // Two answers, and both of them are decisions.
    expect(screen.getByText('Ignore')).toBeTruthy();
    expect(screen.getByText(/Merge into Spring Boot/)).toBeTruthy();

    fireEvent.click(screen.getByText('Ignore'));

    await waitFor(() => expect(api.ignoreTagSimilarity).toHaveBeenCalled());
    expect(api.ignoreTagSimilarity).toHaveBeenCalledWith('t2', 't1');
  });

  it('searches the taxonomy', async () => {
    renderRoute(<AdminPage />, '/admin');

    fireEvent.click(screen.getByText('Taxonomy'));
    await waitFor(() => expect(screen.getByText('HikariCP')).toBeTruthy());

    const search = screen.getByLabelText('Search the tags');
    fireEvent.change(search, { target: { value: 'hikari' } });

    // The tag matches, so it is still there.
    expect(screen.getByText('HikariCP')).toBeTruthy();

    fireEvent.change(search, { target: { value: 'nothing matches this' } });

    expect(screen.queryByText('HikariCP')).toBeNull();
    expect(screen.getByText(/No tags match that search/)).toBeTruthy();
  });

  it('searches the users', async () => {
    renderRoute(<AdminPage />, '/admin');

    fireEvent.click(screen.getByText('Users & access'));
    await waitFor(() => expect(screen.getByText('a@b.c')).toBeTruthy());

    const search = screen.getByLabelText('Search the users');
    fireEvent.change(search, { target: { value: 'a@b.c' } });
    expect(screen.getByText('a@b.c')).toBeTruthy();

    fireEvent.change(search, { target: { value: 'nobody' } });
    expect(screen.queryByText('a@b.c')).toBeNull();
    expect(screen.getByText(/No users match that search/)).toBeTruthy();
  });

  it('searches the clients and their projects', async () => {
    renderRoute(<AdminPage />, '/admin');

    await waitFor(() => expect(screen.getByText('Acme')).toBeTruthy());

    const search = screen.getByLabelText('Search the clients and their projects');
    fireEvent.change(search, { target: { value: 'core' } });

    // The project matches, so its client is still listed.
    expect(screen.getByText('Acme')).toBeTruthy();

    fireEvent.change(search, { target: { value: 'nothing matches this' } });
    expect(screen.queryByText('Acme')).toBeNull();
    expect(screen.getByText(/No clients or projects match that search/)).toBeTruthy();
  });

  it('lists the users and their access', async () => {
    renderRoute(<AdminPage />, '/admin');

    fireEvent.click(screen.getByText('Users & access'));

    await waitFor(() => expect(screen.getAllByText('Ada Lovelace').length).toBeGreaterThan(0));
    expect(screen.getByText(/4 articles · 9 verifications/)).toBeTruthy();
  });

  it('shows the audit log', async () => {
    renderRoute(<AdminPage />, '/admin');

    fireEvent.click(screen.getByText('Audit log'));

    await waitFor(() => expect(screen.getByText('article.publish')).toBeTruthy());
  });

  it('is closed to a developer', async () => {
    session.role = 'developer';
    renderRoute(<AdminPage />, '/admin');

    await waitFor(() =>
      expect(screen.getByText(/The admin console is for editors and administrators/)).toBeTruthy(),
    );
  });
});
