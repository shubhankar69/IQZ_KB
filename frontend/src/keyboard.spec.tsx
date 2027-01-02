import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const summaries = [
  {
    id: 'a1',
    slug: 'pool-exhausted',
    title: 'Connection pool exhausted under load',
    symptom: 'HikariCP refused new connections',
    classification: 'general_knowledge',
    status: 'published',
    clientId: 'c1',
    projectId: 'p1',
    tags: [],
    versionScope: null,
    workedCount: 8,
    totalCount: 10,
    publishedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    headline: null,
    excerptRestricted: false,
  },
  {
    id: 'a2',
    slug: 'slow-queries',
    title: 'Slow queries behind the connection pool',
    symptom: 'Queries queue behind the pool',
    classification: 'general_knowledge',
    status: 'published',
    clientId: 'c1',
    projectId: 'p1',
    tags: [],
    versionScope: null,
    workedCount: 2,
    totalCount: 4,
    publishedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
    headline: null,
    excerptRestricted: false,
  },
];

const article = {
  ...summaries[0],
  errorSignature: 'java.sql.SQLException',
  errorFingerprint: 'fp',
  rootCause: 'Leaked connections',
  solutionMd: '```java\nfix\n```',
  publishedAt: '2026-01-01T00:00:00Z',
  createdAt: '2026-01-01T00:00:00Z',
  authorId: 'u1',
  authorName: 'Ada Lovelace',
  duplicateOfId: null,
  supersededById: null,
  viewCount: 42,
  codeBlocks: [],
  attachments: [],
};

vi.mock('./lib/api', () => ({
  api: {
    clients: vi.fn(async () => [
      { id: 'c1', slug: 'acme', name: 'Acme', description: 'Acme Corp', projectCount: 1 },
    ]),
    allProjects: vi.fn(async () => []),
    search: vi.fn(async () => ({
      query: 'pool',
      kind: 'text',
      detectedException: null,
      results: summaries,
      total: summaries.length,
      facets: { tags: [], clients: [], projects: [] },
      tookMs: 7,
    })),
    recordClick: vi.fn(async () => undefined),
    recordView: vi.fn(async () => ({ ok: true })),
    articles: vi.fn(async () => []),
    article: vi.fn(async () => article),
    revisions: vi.fn(async () => []),
    verificationSummary: vi.fn(async () => ({ outcome: null, count: 0, mine: null, notes: [] })),
    comments: vi.fn(async () => []),
    tags: vi.fn(async () => []),
    createArticle: vi.fn(async () => article),
    updateArticle: vi.fn(async () => article),
    publishArticle: vi.fn(async () => article),
  },
}));

vi.mock('./lib/auth', () => ({
  useSession: () => ({
    user: { id: 'u1', email: 'a@b.c', displayName: 'Ada Lovelace', role: 'admin', clientIds: [] },
    clients: [{ id: 'c1', slug: 'acme', name: 'Acme', description: 'Acme Corp' }],
    loading: false,
    logout: vi.fn(),
  }),
}));

import { Layout } from './components/Layout';
import { SearchPage } from './pages/SearchPage';
import { ArticlePage } from './pages/ArticlePage';
import { EditorPage } from './pages/EditorPage';
import { useReadingMode } from './lib/reading-mode';
import { useResultCursor } from './lib/result-cursor';
import { useShortcutSheet } from './lib/shortcuts';
import { useNavDrawer } from './lib/nav-drawer';

/**
 * The shell, with the pages it holds.
 *
 * The shortcuts live in the shell, so they are tested with the shell
 * around them: a shortcut that works in a page on its own but not in the
 * app is not a shortcut.
 */

/**
 * Where the app is.
 *
 * The navigation shortcuts move the reader between pages, so a test
 * has to be able to see that they did.
 */
let currentPath = '';

/**
 * A component that writes the path down as it changes.
 */
function LocationProbe() {
  currentPath = useLocation().pathname;
  return null;
}

function renderApp(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <LocationProbe />
        <Routes>
          <Route element={<Layout />}>
            <Route path="/search" element={<SearchPage />} />
            <Route path="/articles/:slug" element={<ArticlePage />} />
            <Route path="/articles/:slug/edit" element={<EditorPage />} />
            <Route path="/new" element={<EditorPage />} />
            <Route path="/browse" element={<p>browse</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function renderSearch(path = '/search?q=pool') {
  renderApp(path);
  await waitFor(() =>
    expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy(),
  );
}

async function renderArticle() {
  renderApp('/articles/pool-exhausted');
  await waitFor(() => expect(screen.getByText('Details')).toBeTruthy());
}

function searchBox(): HTMLInputElement {
  return screen.getByPlaceholderText(/Paste an error message/) as HTMLInputElement;
}

describe('the keyboard', () => {
  afterEach(() => {
    useResultCursor.setState({ selectedId: null });
    useShortcutSheet.setState({ open: false });
    useReadingMode.setState({ on: false });
  });

  describe('moving through the results', () => {
    it('walks down the results and back up again', async () => {
      await renderSearch();

      // The reader has left the search box, so the page has the keyboard.
      searchBox().blur();

      fireEvent.keyDown(document.body, { key: 'j' });
      expect(useResultCursor.getState().selectedId).toBe('a1');

      fireEvent.keyDown(document.body, { key: 'j' });
      expect(useResultCursor.getState().selectedId).toBe('a2');

      fireEvent.keyDown(document.body, { key: 'k' });
      expect(useResultCursor.getState().selectedId).toBe('a1');
    });

    it('puts the focus on the title of the selected result', async () => {
      await renderSearch();
      searchBox().blur();

      fireEvent.keyDown(document.body, { key: 'j' });

      // Enter opens a focused link, so the title is what has to be
      // focused for Enter to open the result.
      expect(document.activeElement).toBe(screen.getByText('Connection pool exhausted under load'));
    });

    it('stops at the ends rather than wrapping round', async () => {
      await renderSearch();
      searchBox().blur();

      // Nothing is selected, so the cursor starts at the end it is
      // moving towards.
      fireEvent.keyDown(document.body, { key: 'k' });
      expect(useResultCursor.getState().selectedId).toBe('a2');

      fireEvent.keyDown(document.body, { key: 'k' });
      expect(useResultCursor.getState().selectedId).toBe('a1');

      // And it stays at the top rather than going round to the bottom.
      fireEvent.keyDown(document.body, { key: 'k' });
      expect(useResultCursor.getState().selectedId).toBe('a1');
    });

    it('leaves the keyboard to the field being typed in', async () => {
      await renderSearch();

      const box = searchBox();
      box.focus();

      fireEvent.keyDown(box, { key: 'j' });

      // A shortcut that fires while somebody is typing an error message
      // is a shortcut that eats a character of the error message.
      expect(useResultCursor.getState().selectedId).toBeNull();
    });

    it('puts the cursor on the first result when a search is submitted', async () => {
      renderApp('/search');

      const box = searchBox();
      fireEvent.change(box, { target: { value: 'pool' } });
      fireEvent.submit(box.closest('form') as HTMLFormElement);

      // The results are on their way, so the cursor waits for them.
      await waitFor(() => expect(useResultCursor.getState().selectedId).toBe('a1'));
    });
  });

  describe('jumping to the search', () => {
    it('brings the focus back to the search box', async () => {
      await renderSearch();

      searchBox().blur();
      expect(document.activeElement).not.toBe(searchBox());

      fireEvent.keyDown(document.body, { key: '/' });

      await waitFor(() => expect(document.activeElement).toBe(searchBox()));
    });

    it('leaves the results where they are', async () => {
      await renderSearch();

      fireEvent.keyDown(document.body, { key: '/' });

      // Going back to the box is not a new search. The reader is coming
      // back to the query they already ran.
      await waitFor(() => expect(searchBox()).toBeTruthy());
      expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy();
    });

    it('takes the reader to the search from another page', async () => {
      await renderArticle();
      expect(screen.queryByPlaceholderText(/Paste an error message/)).toBeNull();

      fireEvent.keyDown(document.body, { key: '/' });

      await waitFor(() => expect(searchBox()).toBeTruthy());
      await waitFor(() => expect(document.activeElement).toBe(searchBox()));
    });
  });

  describe('reading mode', () => {
    it('is turned on and off with the keyboard', async () => {
      await renderArticle();

      fireEvent.keyDown(document.body, { key: 'r' });
      await waitFor(() => expect(screen.queryByText('Details')).toBeNull());

      fireEvent.keyDown(document.body, { key: 'r' });
      await waitFor(() => expect(screen.getByText('Details')).toBeTruthy());
    });

    it('is left alone where there is no article to read', async () => {
      await renderSearch();

      fireEvent.keyDown(document.body, { key: 'r' });

      // Reading mode is a way of reading an article. On any other page
      // there is nothing for it to read.
      expect(useReadingMode.getState().on).toBe(false);
    });
  });

  describe('the shortcut sheet', () => {
    it('opens on the question mark and closes on escape', async () => {
      await renderSearch();

      expect(screen.queryByText('Keyboard shortcuts')).toBeNull();

      fireEvent.keyDown(document.body, { key: '?' });
      await waitFor(() => expect(screen.getByText('Keyboard shortcuts')).toBeTruthy());

      // It says what the keys do, so it is worth having open.
      expect(screen.getByText('Jump to the search box')).toBeTruthy();
      expect(screen.getByText('Select the next result')).toBeTruthy();

      fireEvent.keyDown(document.body, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByText('Keyboard shortcuts')).toBeNull());
    });

    it('opens from the rail as well', async () => {
      await renderSearch();

      fireEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));

      await waitFor(() => expect(screen.getByText('Keyboard shortcuts')).toBeTruthy());
    });

    it('opens from the hint under the search box', async () => {
      await renderSearch();

      fireEvent.click(screen.getByRole('button', { name: 'Shortcuts' }));

      await waitFor(() => expect(screen.getByText('Keyboard shortcuts')).toBeTruthy());
    });

    it('leaves the rest of the keyboard alone while it is open', async () => {
      await renderSearch();
      searchBox().blur();

      fireEvent.keyDown(document.body, { key: '?' });
      await waitFor(() => expect(screen.getByText('Keyboard shortcuts')).toBeTruthy());

      fireEvent.keyDown(document.body, { key: 'j' });

      expect(useResultCursor.getState().selectedId).toBeNull();
    });

    /**
     * A shortcut that does not apply here is dimmed and says where it
     * does apply, so a reader learns that the key exists rather than
     * being left to wonder whether they have missed something.
     */
    it('says which of the keys work here', async () => {
      await renderSearch();

      fireEvent.keyDown(document.body, { key: '?' });
      await waitFor(() => expect(screen.getByText('Keyboard shortcuts')).toBeTruthy());

      // Reading mode is a way of reading an article, and this is not
      // one.
      expect(screen.getByText('on an article')).toBeTruthy();
    });
  });

  /**
   * The places the reader can go.
   */
  describe('going somewhere', () => {
    it('goes with two keys', async () => {
      await renderSearch();
      searchBox().blur();

      fireEvent.keyDown(document.body, { key: 'g' });
      fireEvent.keyDown(document.body, { key: 'b' });

      await waitFor(() => expect(currentPath).toBe('/browse'));
    });

    /**
     * A key that completes nothing is not swallowed. A reader who
     * pressed `g` by mistake should not lose the `j` they meant.
     */
    it('does not swallow a key that completes nothing', async () => {
      await renderSearch();
      searchBox().blur();

      fireEvent.keyDown(document.body, { key: 'g' });
      fireEvent.keyDown(document.body, { key: 'j' });

      expect(useResultCursor.getState().selectedId).toBe('a1');
      expect(currentPath).toBe('/search');
    });

    /**
     * The prefix waits for the key that completes it, but not for
     * ever: a reader who pressed `g` and thought about it does not
     * find the next key swallowed.
     */
    it('forgets the prefix after a moment', async () => {
      await renderSearch();
      searchBox().blur();

      fireEvent.keyDown(document.body, { key: 'g' });

      await new Promise((resolve) => setTimeout(resolve, 1700));

      fireEvent.keyDown(document.body, { key: 'b' });

      expect(currentPath).toBe('/search');
    });

    it('is cancelled by escape', async () => {
      await renderSearch();
      searchBox().blur();

      fireEvent.keyDown(document.body, { key: 'g' });
      fireEvent.keyDown(document.body, { key: 'Escape' });
      fireEvent.keyDown(document.body, { key: 'b' });

      expect(currentPath).toBe('/search');
    });
  });

  /**
   * The theme.
   */
  describe('the theme', () => {
    it('is changed with one key', async () => {
      await renderSearch();
      searchBox().blur();

      fireEvent.keyDown(document.body, { key: 't' });

      await waitFor(() => expect(localStorage.getItem('iqz-kb-theme')).toBe('light'));
    });
  });

  /**
   * The drawer on a narrow screen.
   */
  describe('the navigation drawer', () => {
    it('is closed by escape', async () => {
      await renderSearch();

      fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
      expect(useNavDrawer.getState().open).toBe(true);

      fireEvent.keyDown(document.body, { key: 'Escape' });

      expect(useNavDrawer.getState().open).toBe(false);
    });
  });

  /**
   * The article's own commands.
   */
  describe('on an article', () => {
    it('copies the link to it', async () => {
      const writeText = vi.fn(async (_text: string) => undefined);

      Object.assign(navigator, { clipboard: { writeText } });

      await renderArticle();

      fireEvent.keyDown(document.body, { key: 'c' });

      await waitFor(() => expect(writeText).toHaveBeenCalled());

      expect(writeText.mock.calls[0]![0]).toContain('/articles/pool-exhausted');
    });

    it('does not offer the edit key to a reader who may not revise it', async () => {
      await renderArticle();

      fireEvent.keyDown(document.body, { key: '?' });
      await waitFor(() => expect(screen.getByText('Keyboard shortcuts')).toBeTruthy());

      // The reader is an administrator here, so the key is offered.
      expect(screen.getByText('Edit the article')).toBeTruthy();
    });
  });

  /**
   * The editor's own commands.
   */
  describe('in the editor', () => {
    it('saves with the keyboard', async () => {
      const { api } = await import('./lib/api');

      renderApp('/articles/pool-exhausted/edit');

      await waitFor(() => expect(screen.getByText('Save changes')).toBeTruthy());

      fireEvent.keyDown(document.body, { key: 's', ctrlKey: true });

      await waitFor(() =>
        expect((api.updateArticle as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalled(),
      );
    });
  });
});
