import { fakeLogger } from '../../common/testing/log-doubles';
import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { ArticleSelect } from '../../db/types';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticlesService } from './articles.service';

/**
 * The lifecycle.
 *
 * The rule under test is the one about coming back: an article that has
 * been marked outdated can be marked current again, and only an outdated
 * article can be.
 *
 * The failure this guards against is a one way door. Marking an article
 * outdated is a judgement, and a judgement somebody got wrong, or made
 * before the fix was checked again, has to be undoable.
 */
const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'curator@iqz.test',
  displayName: 'Curator',
  role: 'editor',
  clientIds: [],
};

function article(status: ArticleSelect['status']): ArticleSelect {
  return {
    id: 'a1',
    slug: 'pool-exhausted',
    title: 'Connection pool exhausted under load',
    symptom: 'Pool exhausted',
    error_signature: '',
    error_fingerprint: null,
    error_fragment: '',
    root_cause: '',
    solution_md: '',
    code_text: '',
    classification: 'general_knowledge',
    client_id: null,
    project_id: null,
    version_scope: null,
    status,
    duplicate_of_id: null,
    superseded_by_id: null,
    created_by: 'u1',
    updated_by: 'u1',
    deleted_at: null,
    deleted_by: null,
    published_by: null,
    published_at: new Date('2026-01-01T00:00:00Z'),
    view_count: 0,
    impression_count: 0,
    click_count: 0,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-02-01T00:00:00Z'),
  };
}

function build(status: ArticleSelect['status']) {
  const row = article(status);

  const setStatus = vi.fn(async () => {});
  const record = vi.fn(async () => {});

  const service = new ArticlesService(
    {
      findByReference: async () => row,
      setStatus,
      findAuthorNames: async () => new Map(),
    } as never,
    {} as never,
    { forArticle: async () => [], forArticles: async () => new Map() } as never,
    {} as never,
    { listForArticle: async () => [] } as never,
    { list: async () => [] } as never,
    {} as never,
    { forArticle: async () => ({ worked: 0, total: 0 }) } as never,
    {} as never,
    {} as never,
    {} as never,
    { record, recordSafely: record } as never,
    fakeLogger(),
    { idForCurrentToken: async () => null } as never,
  );

  return { service, setStatus, record, row };
}

describe('marking an outdated article current again', () => {
  it('puts an outdated article back in circulation', async () => {
    const { service, setStatus, record } = build('outdated');

    await service.markCurrent(user, 'pool-exhausted');

    expect(setStatus).toHaveBeenCalledWith(user, 'a1', 'published', {
      at: expect.any(Date),
      by: 'u1',
    });

    expect(record).toHaveBeenCalledWith(
      'u1',
      'article.mark_current',
      'article',
      'a1',
      { previousStatus: 'outdated' },
    );
  });

  it('refuses an article that is not outdated', async () => {
    const { service, setStatus } = build('published');

    await expect(service.markCurrent(user, 'pool-exhausted')).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(setStatus).not.toHaveBeenCalled();
  });

  it('refuses a draft, which was never in circulation to begin with', async () => {
    const { service } = build('draft');

    await expect(service.markCurrent(user, 'pool-exhausted')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('restoring an archived article', () => {
  it('puts an archived article back in circulation', async () => {
    const { service, setStatus, record } = build('archived');

    await service.restore(user, 'pool-exhausted');

    expect(setStatus).toHaveBeenCalledWith(user, 'a1', 'published', {
      at: expect.any(Date),
      by: 'u1',
    });

    expect(record).toHaveBeenCalledWith('u1', 'article.restore', 'article', 'a1', {
      previousStatus: 'archived',
    });
  });

  it('refuses an article that is not archived', async () => {
    const { service, setStatus } = build('published');

    await expect(service.restore(user, 'pool-exhausted')).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(setStatus).not.toHaveBeenCalled();
  });
});

describe('publishing an article', () => {
  /**
   * The rules under test are the two that publishing had none of.
   *
   * Publishing puts an article into circulation, so only the author of it
   * or a curator may do it, and only a draft may be published: an article
   * that is already in circulation would have its publisher and its
   * publication date rewritten, and an article that was taken out of
   * circulation would be put back without the curator's say-so.
   */

  const author: AuthenticatedUser = { ...user, id: 'u1', role: 'developer' };
  const colleague: AuthenticatedUser = { ...user, id: 'u2', role: 'developer' };

  it('publishes a draft the caller wrote', async () => {
    const { service, setStatus, record } = build('draft');

    await service.publish(author, 'pool-exhausted');

    expect(setStatus).toHaveBeenCalledWith(author, 'a1', 'published', {
      at: expect.any(Date),
      by: 'u1',
    });

    expect(record).toHaveBeenCalledWith('u1', 'article.publish', 'article', 'a1', {
      previousStatus: 'draft',
    });
  });

  it('refuses to publish somebody else’s article', async () => {
    const { service, setStatus } = build('draft');

    await expect(service.publish(colleague, 'pool-exhausted')).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(setStatus).not.toHaveBeenCalled();
  });

  it('lets a curator publish somebody else’s draft', async () => {
    const { service, setStatus } = build('draft');

    await service.publish(user, 'pool-exhausted');

    expect(setStatus).toHaveBeenCalledWith(user, 'a1', 'published', {
      at: expect.any(Date),
      by: 'u1',
    });
  });

  it('refuses to publish an article that is not a draft', async () => {
    for (const status of ['published', 'outdated', 'archived'] as const) {
      const { service, setStatus } = build(status);

      await expect(service.publish(user, 'pool-exhausted')).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(setStatus).not.toHaveBeenCalled();
    }
  });

  it('says how an article that was taken out of circulation comes back', async () => {
    const { service } = build('outdated');

    await expect(service.publish(user, 'pool-exhausted')).rejects.toThrow(
      'An outdated article comes back by being marked current.',
    );
  });
});
