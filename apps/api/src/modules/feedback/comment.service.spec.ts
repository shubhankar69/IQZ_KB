import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { DataClassification } from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import type { ArticleSelect } from '../../db/types';
import { CommentService } from './comment.service';

/**
 * The discussion on an article.
 *
 * The rules under test are the ones that keep the thread honest: a reply
 * answers a comment on the same article, a credential in a comment is
 * removed before the comment is written down, the thread on a `secret`
 * article says nothing about the article's contents until the reader
 * asks for it, and only the author of a comment (or a curator) may take
 * it off the thread.
 */

const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'dev@iqz.test',
  displayName: 'Dev User',
  role: 'developer',
  clientIds: [],
};

const ARTICLE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ARTICLE_ID = '22222222-2222-4222-8222-222222222222';
const PARENT_ID = '33333333-3333-4333-8333-333333333333';
const REPLY_ID = '55555555-5555-4555-8555-555555555555';

function article(classification: DataClassification = 'general_knowledge'): ArticleSelect {
  return {
    id: ARTICLE_ID,
    slug: 'pool-exhausted',
    title: 'Connection pool exhausted under load',
    symptom: 'Pool exhausted',
    error_signature: '',
    error_fingerprint: null,
    error_fragment: '',
    root_cause: '',
    solution_md: '',
    code_text: '',
    classification,
    client_id: null,
    project_id: null,
    version_scope: null,
    status: 'published',
    duplicate_of_id: null,
    superseded_by_id: null,
    created_by: 'u9',
    updated_by: 'u9',
    deleted_at: null,
    deleted_by: null,
    published_by: null,
    published_at: null,
    view_count: 0,
    impression_count: 0,
    click_count: 0,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-02-01T00:00:00Z'),
  };
}

interface Row {
  id: string;
  article_id: string;
  created_by: string;
  body_md: string;
  parent_id: string | null;
  created_at: Date;
  deleted_at: Date | null;
  deleted_by: string | null;
}

function comment(articleId: string, createdBy = 'u2'): Row {
  return {
    id: PARENT_ID,
    article_id: articleId,
    created_by: createdBy,
    body_md: 'The parent comment.',
    parent_id: null,
    created_at: new Date('2026-02-01T00:00:00Z'),
    deleted_at: null,
    deleted_by: null,
  };
}

interface BuildOptions {
  parent?: Row | undefined;
  rows?: Row[];
  classification?: DataClassification;
}

function build(options: BuildOptions = {}) {
  const create = vi.fn(
    async (_user: unknown, _articleId: string, bodyMd: string, parentId: string | null) => ({
      ...comment(ARTICLE_ID),
      id: '44444444-4444-4444-8444-444444444444',
      body_md: bodyMd,
      parent_id: parentId,
    }),
  );

  const softDelete = vi.fn(async () => {});

  const comments = {
    findById: vi.fn(async () => options.parent),
    create,
    softDelete,
    listForArticle: vi.fn(async () => ({
      rows: options.rows ?? [],
      total: options.rows?.length ?? 0,
    })),
    authorNames: vi.fn(async () => new Map<string, string>()),
  };

  const row = article(options.classification);

  const articles = {
    resolveId: vi.fn(async () => row.id),
    resolve: vi.fn(async () => row),
  };

  const recordSafely = vi.fn(
    async (
      _actor: string | null,
      _action: string,
      _entityType: string,
      _entityId: string | null,
      _meta?: Record<string, unknown>,
    ) => true,
  );

  const service = new CommentService(articles as never, comments as never, {
    recordSafely,
  } as never);

  return { service, comments, create, softDelete, articles, recordSafely };
}

describe('a reply to a comment', () => {
  it('answers a comment on the same article', async () => {
    const { service, create } = build({ parent: comment(ARTICLE_ID) });

    const reply = await service.addComment(user, 'pool-exhausted', 'The reply.', PARENT_ID);

    expect(create).toHaveBeenCalledWith(user, ARTICLE_ID, 'The reply.', PARENT_ID);
    expect(reply.parentId).toBe(PARENT_ID);
  });

  it('refuses a reply to a comment on another article', async () => {
    const { service, create } = build({ parent: comment(OTHER_ARTICLE_ID) });

    await expect(
      service.addComment(user, 'pool-exhausted', 'The reply.', PARENT_ID),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a reply to a comment that is not there', async () => {
    const { service, create } = build({ parent: undefined });

    await expect(
      service.addComment(user, 'pool-exhausted', 'The reply.', PARENT_ID),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(create).not.toHaveBeenCalled();
  });

  it('leaves a comment with no parent alone', async () => {
    const { service, create } = build({ parent: comment(OTHER_ARTICLE_ID) });

    await service.addComment(user, 'pool-exhausted', 'A note.');

    expect(create).toHaveBeenCalledWith(user, ARTICLE_ID, 'A note.', null);
  });
});

/**
 * A credential pasted into a comment.
 *
 * The comment is stored, because a comment that cannot be written is a
 * conversation that cannot happen: a developer pasting a connection
 * string into a comment is usually pasting the one that broke. The
 * credential is removed instead, and the removal is on the record.
 */
describe('a credential in a comment', () => {
  it('is removed before the comment is stored', async () => {
    const { service, create } = build();

    await service.addComment(
      user,
      'pool-exhausted',
      'The broken one had password=hunter2 in it',
    );

    const stored = create.mock.calls[0]?.[2] ?? '';
    expect(stored).not.toContain('hunter2');
    expect(stored).toContain('[redacted]');
  });

  it('comes back to the author as it was stored', async () => {
    const { service } = build();

    const written = await service.addComment(
      user,
      'pool-exhausted',
      'The broken one had password=hunter2 in it',
    );

    expect(written.bodyMd).not.toContain('hunter2');
  });

  it('is written to the audit log', async () => {
    const { service, recordSafely } = build();

    await service.addComment(
      user,
      'pool-exhausted',
      'the token was ghp_0123456789abcdefghijklmnopqrstuvwxyz',
    );

    expect(recordSafely).toHaveBeenCalledTimes(1);
    expect(recordSafely.mock.calls[0]?.[1]).toBe('comment.redact');
    expect(recordSafely.mock.calls[0]?.[3]).toBe(ARTICLE_ID);
  });

  it('leaves an ordinary comment alone, and says nothing about it', async () => {
    const { service, create, recordSafely } = build();

    await service.addComment(user, 'pool-exhausted', 'Worked for us on 3.2.1.');

    expect(create).toHaveBeenCalledWith(user, ARTICLE_ID, 'Worked for us on 3.2.1.', null);
    expect(recordSafely).not.toHaveBeenCalled();
  });
});

/**
 * The thread on a `secret` article.
 *
 * The article withholds its body, and the thread has to withhold its
 * words for the same reason: a comment is a place a credential is
 * pasted, and a secret article is an article that holds one.
 */
describe('the thread on a secret article', () => {
  function secretThread() {
    return build({
      classification: 'secret',
      rows: [
        {
          ...comment(ARTICLE_ID),
          body_md: 'The connection string was postgres://app:hunter2@db/x',
        },
      ],
    });
  }

  it('says nothing about the article until the reader asks', async () => {
    const { service } = secretThread();

    const { comments } = await service.listComments(user, 'pool-exhausted');

    expect(comments[0]?.bodyMd).toBe('');
    expect(comments[0]?.contentRestricted).toBe(true);
  });

  it('gives the words back when the reveal is asked for', async () => {
    const { service } = secretThread();

    const { comments } = await service.listComments(user, 'pool-exhausted', true);

    expect(comments[0]?.bodyMd).toContain('hunter2');
    expect(comments[0]?.contentRestricted).toBeUndefined();
  });

  it('writes the reveal to the audit log', async () => {
    const { service, recordSafely } = build({ classification: 'secret' });

    await service.listComments(user, 'pool-exhausted', true);

    expect(recordSafely).toHaveBeenCalledTimes(1);
    expect(recordSafely.mock.calls[0]?.[1]).toBe('article.reveal');
  });

  it('does not write a reveal for a reader who did not ask', async () => {
    const { service, recordSafely } = build({ classification: 'secret' });

    await service.listComments(user, 'pool-exhausted');

    expect(recordSafely).not.toHaveBeenCalled();
  });

  it('leaves an ordinary article alone', async () => {
    const { service } = build({
      rows: [{ ...comment(ARTICLE_ID), body_md: 'Worked for us on 3.2.1.' }],
    });

    const { comments } = await service.listComments(user, 'pool-exhausted');

    expect(comments[0]?.bodyMd).toBe('Worked for us on 3.2.1.');
    expect(comments[0]?.contentRestricted).toBeUndefined();
  });
});

/**
 * Deleting a comment.
 *
 * The thread is read by everybody for as long as the article exists, so
 * a comment that should not be there has to be able to go, and only the
 * people with standing may take it down.
 */
describe('deleting a comment', () => {
  it('lets the author delete their own comment', async () => {
    const { service, softDelete } = build({ parent: comment(ARTICLE_ID, 'u1') });

    await service.deleteComment(user, 'pool-exhausted', PARENT_ID);

    expect(softDelete).toHaveBeenCalledTimes(1);
  });

  it('refuses a developer who is not the author', async () => {
    const { service, softDelete } = build({ parent: comment(ARTICLE_ID, 'u2') });

    await expect(service.deleteComment(user, 'pool-exhausted', PARENT_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(softDelete).not.toHaveBeenCalled();
  });

  it('refuses a viewer', async () => {
    const { service, softDelete } = build({ parent: comment(ARTICLE_ID, 'u2') });

    await expect(
      service.deleteComment({ ...user, role: 'viewer' }, 'pool-exhausted', PARENT_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(softDelete).not.toHaveBeenCalled();
  });

  it('lets a curator delete somebody else\'s comment', async () => {
    const { service, softDelete } = build({ parent: comment(ARTICLE_ID, 'u2') });

    await service.deleteComment({ ...user, role: 'editor' }, 'pool-exhausted', PARENT_ID);

    expect(softDelete).toHaveBeenCalledTimes(1);
  });

  it('writes the deletion to the audit log', async () => {
    const { service, recordSafely } = build({ parent: comment(ARTICLE_ID, 'u1') });

    await service.deleteComment(user, 'pool-exhausted', PARENT_ID);

    expect(recordSafely).toHaveBeenCalledTimes(1);
    expect(recordSafely.mock.calls[0]?.[1]).toBe('comment.delete');
    expect(recordSafely.mock.calls[0]?.[3]).toBe(ARTICLE_ID);
  });

  it('refuses a comment that is not on the article', async () => {
    const { service, softDelete } = build({ parent: comment(OTHER_ARTICLE_ID, 'u1') });

    await expect(service.deleteComment(user, 'pool-exhausted', PARENT_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(softDelete).not.toHaveBeenCalled();
  });
});

/**
 * A reply whose comment is gone.
 *
 * Deleting a comment does not delete the answers to it: the answer is
 * somebody's, and it stands whatever the question said. What it does not
 * do is point at a comment the reader cannot see.
 */
describe('a reply whose parent was deleted', () => {
  it('is shown as a comment of its own', async () => {
    const { service } = build({
      rows: [{ ...comment(ARTICLE_ID), id: REPLY_ID, parent_id: PARENT_ID }],
    });

    const { comments } = await service.listComments(user, 'pool-exhausted');

    expect(comments[0]?.parentId).toBeNull();
  });

  it('keeps the parent of a reply that is still there', async () => {
    const { service } = build({
      rows: [
        { ...comment(ARTICLE_ID), id: PARENT_ID },
        { ...comment(ARTICLE_ID), id: REPLY_ID, parent_id: PARENT_ID },
      ],
    });

    const { comments } = await service.listComments(user, 'pool-exhausted');

    expect(comments[1]?.parentId).toBe(PARENT_ID);
  });
});

/**
 * The thread is read a page at a time.
 *
 * A thread is read by everybody, for as long as the article exists, so a
 * thread that grows without limit is a read that grows without limit. The page is what bounds it.
 */
describe('a thread longer than one page', () => {
  const many = (count: number): Row[] =>
    Array.from({ length: count }, (_, index) => ({
      ...comment(ARTICLE_ID),
      id: `c${index}`,
      body_md: `Comment ${index}.`,
      created_at: new Date(Date.UTC(2026, 1, 1, 0, index)),
    }));

  it('returns the most recent comments when no limit is given', async () => {
    const { service } = build({ rows: many(250) });

    const { comments, total } = await service.listComments(user, 'pool-exhausted');

    expect(total).toBe(250);
    expect(comments).toHaveLength(200);
    expect(comments[0]?.bodyMd).toBe('Comment 50.');
    expect(comments[199]?.bodyMd).toBe('Comment 249.');
  });

  it('says that there are comments before the page', async () => {
    const { service } = build({ rows: many(250) });

    const { hasEarlier } = await service.listComments(user, 'pool-exhausted');

    expect(hasEarlier).toBe(true);
  });

  it('says that there are none when the thread fits on the page', async () => {
    const { service } = build({ rows: many(3) });

    const { hasEarlier, hasLater, total } = await service.listComments(user, 'pool-exhausted');

    expect(total).toBe(3);
    expect(hasEarlier).toBe(false);
    expect(hasLater).toBe(false);
  });

  it('walks backwards through the thread with the offset', async () => {
    const { service } = build({ rows: many(250) });

    const { comments, hasEarlier, hasLater } = await service.listComments(
      user,
      'pool-exhausted',
      false,
      50,
      50,
    );

    expect(comments).toHaveLength(50);
    expect(comments[0]?.bodyMd).toBe('Comment 150.');
    expect(comments[49]?.bodyMd).toBe('Comment 199.');
    expect(hasEarlier).toBe(true);
    expect(hasLater).toBe(true);
  });

  it('refuses a limit that is not a number', async () => {
    const { service } = build({ rows: many(250) });

    const { comments } = await service.listComments(user, 'pool-exhausted', false, Number.NaN);

    expect(comments).toHaveLength(200);
  });
});
