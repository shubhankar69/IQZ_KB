import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { ArticleSelect, ArticleShareLinkSelect } from '../../db/types';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { hashShareToken } from '../../common/share-token';
import { RefusalException } from '../../common/refusal';
import { ArticlesService } from './articles.service';

/**
 * The share links of a secret article.
 *
 * A link lets any signed-in colleague open one `secret` article they
 * could not otherwise read (migration 032), so the rules about who may
 * make one and what it may be made for are the whole of what stands
 * between a link and a leak. They are checked here, against the service
 * that enforces them.
 */

const AUTHOR: AuthenticatedUser = {
  id: 'u-author',
  keycloakSub: 'sub-author',
  email: 'author@iqz.test',
  displayName: 'Author',
  role: 'developer',
  clientIds: [],
};

const EDITOR: AuthenticatedUser = { ...AUTHOR, id: 'u-editor', role: 'editor' };
const OTHER: AuthenticatedUser = { ...AUTHOR, id: 'u-other', role: 'developer' };

const LINK_ID = '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c';

function article(overrides: Partial<ArticleSelect> = {}): ArticleSelect {
  return {
    id: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
    slug: 'leaked-credentials-in-the-ci-log',
    title: 'Leaked credentials in the CI log',
    symptom: '',
    error_signature: '',
    error_fingerprint: null,
    error_fragment: '',
    root_cause: '',
    solution_md: '',
    code_text: '',
    classification: 'secret',
    client_id: 'c1',
    project_id: null,
    version_scope: null,
    status: 'published',
    duplicate_of_id: null,
    superseded_by_id: null,
    created_by: AUTHOR.id,
    updated_by: AUTHOR.id,
    deleted_at: null,
    deleted_by: null,
    published_by: null,
    published_at: null,
    view_count: 0,
    impression_count: 0,
    click_count: 0,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-02-01T00:00:00Z'),
    ...overrides,
  };
}

function build(row: ArticleSelect = article()) {
  const create = vi.fn(
    async (_user: unknown, _values: { articleId: string; tokenHash: string }) => ({
      id: LINK_ID,
      article_id: row.id,
      token_hash: 'stored',
      created_at: new Date('2026-03-01T00:00:00Z'),
      created_by: AUTHOR.id,
      updated_at: new Date('2026-03-01T00:00:00Z'),
      updated_by: AUTHOR.id,
      deleted_at: null,
      deleted_by: null,
    }),
  );
  const listForArticle = vi.fn(async (): Promise<ArticleShareLinkSelect[]> => [
    {
      id: LINK_ID,
      article_id: row.id,
      token_hash: 'stored',
      created_at: new Date('2026-03-01T00:00:00Z'),
      created_by: AUTHOR.id,
      updated_at: new Date('2026-03-01T00:00:00Z'),
      updated_by: AUTHOR.id,
      deleted_at: null,
      deleted_by: null,
    },
  ]);
  const revoke = vi.fn(async () => true);
  const recordSafely = vi.fn(async () => true);

  const service = new ArticlesService(
    { findByReference: async () => row } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { recordSafely } as never,
    { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } as never,
    { create, listForArticle, revoke, idForCurrentToken: async () => null } as never,
  );

  return { service, create, listForArticle, revoke, recordSafely };
}

describe('creating a share link', () => {
  it('lets the author make one, and hands back a token', async () => {
    const { service, create } = build();

    const link = await service.createShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log');

    expect(link.id).toBe(LINK_ID);
    expect(link.articleId).toBe('1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed');
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('lets a curator make one for somebody else\'s article', async () => {
    const { service } = build();

    await expect(service.createShareLink(EDITOR, 'leaked-credentials-in-the-ci-log')).resolves
      .toBeTruthy();
  });

  it('refuses a developer who is neither the author nor a curator', async () => {
    const { service, create } = build();

    await expect(service.createShareLink(OTHER, 'leaked-credentials-in-the-ci-log')).rejects.toThrow(
      RefusalException,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('stores the hash of the token, never the token', async () => {
    const { service, create } = build();

    const link = await service.createShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log');

    const stored = create.mock.calls[0]?.[1];
    expect(stored?.tokenHash).toBe(hashShareToken(link.token));
    expect(stored?.tokenHash).not.toBe(link.token);
  });

  it('gives every link a token of its own', async () => {
    const { service } = build();

    const first = await service.createShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log');
    const second = await service.createShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log');

    expect(first.token).not.toBe(second.token);
  });

  it('records who made the link', async () => {
    const { service, recordSafely } = build();

    await service.createShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log');

    expect(recordSafely).toHaveBeenCalledWith(
      AUTHOR.id,
      'article.share_link_created',
      'article',
      '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
      { shareLinkId: LINK_ID },
    );
  });

  it('refuses an article that is not secret', async () => {
    const { service, create } = build(article({ classification: 'client_confidential' }));

    await expect(
      service.createShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log'),
    ).rejects.toThrow(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a draft', async () => {
    const { service, create } = build(article({ status: 'draft' }));

    await expect(
      service.createShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log'),
    ).rejects.toThrow(/draft/);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses an archived article', async () => {
    const { service, create } = build(article({ status: 'archived' }));

    await expect(
      service.createShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log'),
    ).rejects.toThrow(/archived/);
    expect(create).not.toHaveBeenCalled();
  });

  it('allows an outdated article, which is still in the knowledge base', async () => {
    const { service } = build(article({ status: 'outdated' }));

    await expect(service.createShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log')).resolves
      .toBeTruthy();
  });
});

describe('listing share links', () => {
  it('shows the links of an article to its author, without a token', async () => {
    const { service } = build();

    const links = await service.listShareLinks(AUTHOR, 'leaked-credentials-in-the-ci-log');

    expect(links).toEqual([
      {
        id: LINK_ID,
        articleId: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
        createdAt: '2026-03-01T00:00:00.000Z',
      },
    ]);
  });

  it('refuses a developer who is neither the author nor a curator', async () => {
    const { service, listForArticle } = build();

    await expect(service.listShareLinks(OTHER, 'leaked-credentials-in-the-ci-log')).rejects.toThrow(
      RefusalException,
    );
    expect(listForArticle).not.toHaveBeenCalled();
  });
});

describe('revoking a share link', () => {
  it('revokes a link of the article and records it', async () => {
    const { service, revoke, recordSafely } = build();

    await service.revokeShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log', LINK_ID);

    expect(revoke).toHaveBeenCalledWith(AUTHOR, '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed', LINK_ID);
    expect(recordSafely).toHaveBeenCalledWith(
      AUTHOR.id,
      'article.share_link_revoked',
      'article',
      '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
      { shareLinkId: LINK_ID },
    );
  });

  it('says so when there was no live link with that id', async () => {
    const { service, revoke, recordSafely } = build();
    revoke.mockResolvedValueOnce(false);

    await expect(
      service.revokeShareLink(AUTHOR, 'leaked-credentials-in-the-ci-log', LINK_ID),
    ).rejects.toThrow(NotFoundException);
    expect(recordSafely).not.toHaveBeenCalled();
  });

  it('refuses a developer who is neither the author nor a curator', async () => {
    const { service, revoke } = build();

    await expect(
      service.revokeShareLink(OTHER, 'leaked-credentials-in-the-ci-log', LINK_ID),
    ).rejects.toThrow(RefusalException);
    expect(revoke).not.toHaveBeenCalled();
  });
});
