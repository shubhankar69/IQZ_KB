import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import type { ArticleSelect } from '../../db/types';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticlesService } from './articles.service';

/**
 * Editing an article by its slug.
 *
 * The route accepts a slug as well as a uuid, and the service resolves
 * either of them to the row before it writes. The write itself used the
 * raw parameter, so a `PATCH` addressed by slug sent the slug to a
 * `uuid` column and Postgres answered `22P02`, which the global filter
 * turned into a 500. The caller was told the server was broken, and
 * nothing was written.
 *
 * Every other write path in the module resolved first. This is the
 * regression test for the one that did not.
 */

const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'curator@iqz.test',
  displayName: 'Curator',
  role: 'editor',
  clientIds: [],
};

function row(): ArticleSelect {
  return {
    id: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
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
    status: 'draft',
    duplicate_of_id: null,
    superseded_by_id: null,
    created_by: 'u1',
    updated_by: 'u1',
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

function build() {
  const article = row();

  const update = vi.fn(async (_user: unknown, _id: string, _patch: unknown) => {});
  const replace = vi.fn(async (_user: unknown, _id: string, _markdown: string) => {});
  const setForArticle = vi.fn(async (_user: unknown, _id: string, _tags: unknown) => {});
  const snapshot = vi.fn(async (_user: unknown, _id: string, _summary: string) => {});
  const recordSafely = vi.fn(
    async (
      _actor: string | null,
      _action: string,
      _entityType: string,
      _entityId: string | null,
      _meta?: Record<string, unknown>,
    ) => true,
  );

  const service = new ArticlesService(
    {
      findByReference: async () => article,
      update,
      setStatus: vi.fn(async () => {}),
      findAuthorNames: async () => new Map(),
    } as never,
    {} as never,
    { forArticle: async () => [], forArticles: async () => new Map() } as never,
    { setForArticle } as never,
    { listForArticle: async () => [] } as never,
    { list: async () => [], replace } as never,
    { snapshot } as never,
    { forArticle: async () => ({ worked: 0, total: 0 }) } as never,
    {} as never,
    {} as never,
    {} as never,
    { recordSafely } as never,
    { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } as never,
    { idForCurrentToken: async () => null } as never,
  );

  return { service, update, replace, setForArticle, snapshot, recordSafely };
}

describe('editing an article addressed by its slug', () => {
  it('writes with the id the slug resolved to, not with the slug', async () => {
    const { service, update } = build();

    await service.update(user, 'pool-exhausted', { title: 'A new title' });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]?.[1]).toBe('6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c');
  });

  it('writes the code blocks with the resolved id too', async () => {
    const { service, replace } = build();

    await service.update(user, 'pool-exhausted', { solutionMd: '```sql\nselect 1;\n```' });

    expect(replace.mock.calls[0]?.[1]).toBe('6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c');
  });

  it('writes the tags with the resolved id too', async () => {
    const { service, setForArticle } = build();

    await service.update(user, 'pool-exhausted', { tags: [{ slug: 'postgres', source: 'author' }] });

    expect(setForArticle.mock.calls[0]?.[1]).toBe('6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c');
  });

  it('snapshots the revision against the resolved id', async () => {
    const { service, snapshot } = build();

    await service.update(user, 'pool-exhausted', { title: 'A new title' });

    expect(snapshot.mock.calls[0]?.[1]).toBe('6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c');
  });

  it('records the audit row against the resolved id', async () => {
    const { service, recordSafely } = build();

    await service.update(user, 'pool-exhausted', { title: 'A new title' });

    expect(recordSafely.mock.calls[0]?.[3]).toBe('6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c');
  });

  it('does not put the slug in a uuid column', async () => {
    const { service, update } = build();

    await service.update(user, 'pool-exhausted', { title: 'A new title' });

    const id = update.mock.calls[0]?.[1];
    expect(id).not.toBe('pool-exhausted');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  /**
   * A patch that changes nothing is a mistake, not a no-op.
   *
   * A field that was not mentioned keeps its value, so a patch that
   * mentions nothing changes nothing. Writing the row as it already was
   * says the caller changed something when they did not, and it records
   * a revision snapshot and an audit entry for a change that never
   * happened. The clients, the projects and the tags all refuse it.
   */
  it('refuses a patch that mentions nothing', async () => {
    const { service, update, snapshot, recordSafely } = build();

    await expect(service.update(user, 'pool-exhausted', {})).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(update).not.toHaveBeenCalled();
    expect(snapshot).not.toHaveBeenCalled();
    expect(recordSafely).not.toHaveBeenCalled();
  });

  it('accepts a patch that mentions a field', async () => {
    const { service, update } = build();

    await service.update(user, 'pool-exhausted', { title: 'A new title' });

    expect(update).toHaveBeenCalledTimes(1);
  });
});
