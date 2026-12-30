import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Article, ArticleStatus } from '@iqz-kb/shared';
import { api } from '../../lib/api';
import { queryKeys } from '../../lib/query-keys';
import { ArticleActions } from './ArticleActions';

vi.mock('../../lib/api', () => ({
  api: {
    publishArticle: vi.fn(async () => undefined),
    markOutdated: vi.fn(async () => undefined),
    markCurrent: vi.fn(async () => undefined),
    archiveArticle: vi.fn(async () => undefined),
    restore: vi.fn(async () => undefined),
    deleteArticle: vi.fn(async () => ({ ok: true })),
  },
}));

/**
 * The actions panel.
 *
 * The panel is a list of things that can be done to an article, and it
 * sits in a column of hairline-divided lists, so it is built out of
 * rows. It used to be a stack of buttons in two different styles, with
 * one action missing its icon, and nothing said they belonged together.
 *
 * The test guards the part that is easy to regress silently: every action
 * carries an icon, so every label starts at the same distance from the
 * left edge.
 */

function article(status: ArticleStatus): Article {
  return {
    id: 'a1',
    slug: 'pool-exhausted',
    title: 'Connection pool exhausted under load',
    symptom: 'Pool exhausted',
    errorSignature: '',
    errorFingerprint: null,
    rootCause: '',
    solutionMd: '',
    classification: 'general_knowledge',
    status,
    clientId: null,
    projectId: null,
    tags: [],
    versionScope: null,
    workedCount: 0,
    totalCount: 0,
    publishedAt: null,
    updatedAt: '2026-02-01T00:00:00Z',
    createdAt: '2026-02-01T00:00:00Z',
    authorId: 'u1',
    duplicateOfId: null,
    supersededById: null,
    viewCount: 0,
    codeBlocks: [],
    attachments: [],
    excerptRestricted: false,
  };
}

function renderPanel(
  status: ArticleStatus = 'published',
  overrides: { canEdit?: boolean; canCurate?: boolean; canDelete?: boolean } = {},
  client: QueryClient = new QueryClient(),
) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ArticleActions
          article={article(status)}
          canEdit={overrides.canEdit ?? true}
          canCurate={overrides.canCurate ?? true}
          canDelete={overrides.canDelete ?? true}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('the actions panel', () => {
  it('offers every action a published article can take', () => {
    renderPanel('published');

    expect(screen.getByText('Edit article')).toBeTruthy();
    expect(screen.getByText('Mark outdated')).toBeTruthy();
    expect(screen.getByText('Archive')).toBeTruthy();
    expect(screen.getByText('Delete article')).toBeTruthy();
  });

  it('gives every action an icon, so the labels line up', () => {
    renderPanel('published');

    for (const label of ['Edit article', 'Mark outdated', 'Archive', 'Delete article']) {
      const row = screen.getByText(label).closest('a, button');
      expect(row, `${label} has no row`).toBeTruthy();
      expect(row?.querySelector('svg'), `${label} has no icon`).toBeTruthy();
    }
  });

  it('offers publishing a draft, and not the demotions', () => {
    renderPanel('draft');

    expect(screen.getByText('Publish')).toBeTruthy();
    expect(screen.queryByText('Mark outdated')).toBeNull();
  });

  /**
   * Publishing belongs to the author and to the curators.
   *
   * The Publish button had no permission guard at all, while every other
   * action in the panel had one. A reader who opened a draft was offered
   * a Publish button, and the API refused it. The refusal was invisible,
   * so the reader was left with a draft that looked exactly as it had
   * before they pressed the button.
   */
  it('keeps the Publish button from a reader who may not publish', () => {
    renderPanel('draft', { canEdit: false });

    expect(screen.queryByText('Publish')).toBeNull();
  });

  it('offers the Publish button to the author', () => {
    renderPanel('draft', { canEdit: true });

    expect(screen.getByText('Publish')).toBeTruthy();
  });

  /**
   * A refused action says so.
   *
   * The mutation used to fail silently: the API refused it, the button
   * went back to its idle state, and the article's status badge still
   * said what it had always said. A reader who marked an article
   * outdated and was refused had no way of knowing that nothing had
   * happened.
   */
  it('says so when an action is refused', async () => {
    (api.markOutdated as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('Only an editor can mark this article outdated.'),
    );

    renderPanel('published');

    fireEvent.click(screen.getByText('Mark outdated'));

    await waitFor(() =>
      expect(screen.getByText('Only an editor can mark this article outdated.')).toBeTruthy(),
    );
  });

  it('hides the curation actions from a developer', () => {
    renderPanel('published', { canCurate: false });

    expect(screen.getByText('Edit article')).toBeTruthy();
    expect(screen.queryByText('Mark outdated')).toBeNull();
    expect(screen.queryByText('Archive')).toBeNull();
  });

  it('asks before deleting, and cancelling deletes nothing', () => {
    renderPanel('published');

    fireEvent.click(screen.getByText('Delete article'));

    // The confirmation has to spell out what is about to happen.
    expect(screen.getByText(/recorded against your name/)).toBeTruthy();
    expect(screen.getByText('Cancel')).toBeTruthy();

    fireEvent.click(screen.getByText('Cancel'));

    expect(screen.queryByText(/recorded against your name/)).toBeNull();
    expect(screen.getByText('Delete article')).toBeTruthy();
  });

  it('offers marking an outdated article current again', async () => {
    renderPanel('outdated');

    expect(screen.getByText('Mark current')).toBeTruthy();
    expect(screen.queryByText('Mark outdated')).toBeNull();

    fireEvent.click(screen.getByText('Mark current'));

    await waitFor(() => expect(api.markCurrent).toHaveBeenCalledWith('a1'));
  });

  it('keeps the way back out of the hands of a developer', () => {
    renderPanel('outdated', { canCurate: false });

    // Only a curator can take an article out of date, so only a curator
    // can put it back.
    expect(screen.queryByText('Mark current')).toBeNull();
  });

  it('offers restoring an archived article', async () => {
    renderPanel('archived');

    expect(screen.getByText('Restore')).toBeTruthy();
    expect(screen.queryByText('Archive')).toBeNull();

    fireEvent.click(screen.getByText('Restore'));

    await waitFor(() => expect(api.restore).toHaveBeenCalledWith('a1'));
  });

  it('keeps the way back out of circulation in the hands of a developer', () => {
    renderPanel('archived', { canCurate: false });

    expect(screen.queryByText('Restore')).toBeNull();
  });

  it('tells the page that the article changed', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(queryKeys.article('pool-exhausted', false), article('published'));

    renderPanel('published', {}, client);

    fireEvent.click(screen.getByText('Mark outdated'));

    /**
     * The page has to learn that the article changed.
     *
     * The keys used to be handed to `invalidateQueries` as a list, which
     * is one key that happens to be a list, and it matched nothing: the
     * page went on showing the article as it was until it was reloaded
     * by hand.
     */
    await waitFor(() =>
      expect(
        client.getQueryState(queryKeys.article('pool-exhausted', false))?.isInvalidated,
      ).toBe(true),
    );
  });
});
