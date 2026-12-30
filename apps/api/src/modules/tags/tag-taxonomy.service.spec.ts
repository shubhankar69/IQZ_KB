import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import type { AuditService } from '../../db/audit.service';
import type { ArticleTagRepository } from './article-tag.repository';
import type { TagAliasRepository } from './tag-alias.repository';
import type { TagSimilarityRepository } from './tag-similarity.repository';
import { TagTaxonomyService } from './tag-taxonomy.service';
import type { TagRepository } from './tag.repository';

/**
 * The guards that keep the taxonomy honest.
 *
 * Three of them, and they are the same rule seen from three sides: a tag
 * that articles are filed under is a curated tag, and a curated tag
 * means something.
 *
 *   The edit path let a curator change the kind of a tag that articles
 *   were filed under. A curated tag that becomes free-form is no longer
 *   curated, so the delete path lets it go, and the articles are left
 *   filed under a tag that appears in no taxonomy list.
 *
 *   The promote path accepted free-form as the kind to promote to. A
 *   promotion makes a tag curated, and a curated tag that is also
 *   free-form passes the merge guard for a reason that has nothing to do
 *   with the merge.
 *
 *   The delete path never looked at the aliases. An alias records a
 *   spelling rather than a row, so it survives the tag it names, and the
 *   spelling then resolves to nothing: the next article that uses it is
 *   filed under a brand new free-form tag that appears in no taxonomy
 *   list.
 */

const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'curator@iqz.test',
  displayName: 'Curator',
  role: 'editor',
  clientIds: [],
};

function tagRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
    slug: 'spring-boot',
    display_name: 'Spring Boot',
    kind: 'technology',
    is_canonical: true,
    ...overrides,
  };
}

/**
 * The service, with the rows it reads said out loud.
 *
 * `articles` is how many articles are filed under the tag, and `aliases`
 * is the spellings that resolve to it.
 */
function build(options: { articles?: number; aliases?: string[]; tag?: Record<string, unknown> } = {}) {
  const tags = {
    findById: vi.fn(async (_user: unknown, _id: string) => tagRow(options.tag)),
    findBySlug: vi.fn(async (_user: unknown, _slug: string) => undefined),
    create: vi.fn(async () => ({ id: 'tag-1' })),
    update: vi.fn(
      async (_user: unknown, _id: string, _patch: Record<string, unknown>) =>
        tagRow(options.tag),
    ),
    remove: vi.fn(async (_user: unknown, _id: string) => {}),
  };

  const articleTags = {
    countForTag: vi.fn(async () => options.articles ?? 0),
    moveToCanonical: vi.fn(async () => {}),
  };

  const aliases = {
    findForCanonical: vi.fn(async () => options.aliases ?? []),
    create: vi.fn(async () => {}),
  };

  const similarities = {
    ignore: vi.fn(async () => {}),
    unignore: vi.fn(async () => {}),
    list: vi.fn(async () => []),
  };

  const audit = {
    recordSafely: vi.fn(async () => true),
  };

  const service = new TagTaxonomyService(
    tags as unknown as TagRepository,
    articleTags as unknown as ArticleTagRepository,
    aliases as unknown as TagAliasRepository,
    similarities as unknown as TagSimilarityRepository,
    audit as unknown as AuditService,
  );

  return { service, tags, articleTags, aliases, audit };
}

describe('changing the kind of a tag', () => {
  it('refuses a kind change for a tag that articles are filed under', async () => {
    const { service, tags } = build({ articles: 3 });

    await expect(
      service.update(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', { kind: 'freeform' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tags.update).not.toHaveBeenCalled();
  });

  it('says how many articles are filed under the tag', async () => {
    const { service } = build({ articles: 3 });

    await expect(
      service.update(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', { kind: 'freeform' }),
    ).rejects.toThrow(/3 articles/);
  });

  it('changes the kind of a tag that nothing is filed under', async () => {
    const { service, tags } = build({ articles: 0 });

    await service.update(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', { kind: 'freeform' });

    expect(tags.update).toHaveBeenCalledTimes(1);
    expect(tags.update.mock.calls[0]?.[2]).toMatchObject({
      kind: 'freeform',
      is_canonical: false,
    });
  });

  it('leaves the name and the slug alone when it refuses', async () => {
    const { service, tags } = build({ articles: 3 });

    await expect(
      service.update(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', {
        displayName: 'Spring Boot 2',
        kind: 'freeform',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tags.update).not.toHaveBeenCalled();
  });

  it('renames a tag that articles are filed under', async () => {
    const { service, tags, articleTags } = build({ articles: 3 });

    await service.update(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', {
      displayName: 'Spring Boot 2',
    });

    expect(tags.update).toHaveBeenCalledTimes(1);
    expect(articleTags.countForTag).not.toHaveBeenCalled();
  });

  it('accepts a patch that carries the kind the tag already has', async () => {
    const { service, tags } = build({ articles: 3 });

    await service.update(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', {
      kind: 'technology',
    });

    expect(tags.update).toHaveBeenCalledTimes(1);
  });

  it('refuses a change of one curated kind into another', async () => {
    const { service, tags } = build({ articles: 3 });

    await expect(
      service.update(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', {
        kind: 'error_code',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tags.update).not.toHaveBeenCalled();
  });
});

describe('promoting a tag', () => {
  it('refuses free-form as the kind to promote to', async () => {
    const { service, tags } = build();

    await expect(
      service.promote(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', 'freeform'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tags.update).not.toHaveBeenCalled();
  });

  it('promotes a tag to a curated kind', async () => {
    const { service, tags } = build();

    await service.promote(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', 'technology');

    expect(tags.update).toHaveBeenCalledTimes(1);
    expect(tags.update.mock.calls[0]?.[2]).toMatchObject({
      kind: 'technology',
      is_canonical: true,
    });
  });
});

describe('deleting a tag', () => {
  it('refuses a tag that aliases point at', async () => {
    const { service, tags } = build({ aliases: ['springboot'] });

    await expect(
      service.remove(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tags.remove).not.toHaveBeenCalled();
  });

  it('names the aliases it refuses over', async () => {
    const { service } = build({ aliases: ['springboot', 'sb'] });

    await expect(
      service.remove(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c'),
    ).rejects.toThrow(/springboot/);
  });

  it('says how many aliases there are', async () => {
    const { service } = build({ aliases: ['springboot', 'sb'] });

    await expect(
      service.remove(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c'),
    ).rejects.toThrow(/2 aliases/);
  });

  /**
   * The same dangling alias, on a tag that was never curated.
   *
   * The reason a free-form tag is safe to delete is that nothing is
   * filed under it, not that the aliases would survive the deletion.
   * The alias records a spelling, and the spelling outlives the tag.
   */
  it('refuses a free-form tag that aliases point at', async () => {
    const { service, tags } = build({
      aliases: ['springboot'],
      tag: { kind: 'freeform', is_canonical: false },
    });

    await expect(
      service.remove(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tags.remove).not.toHaveBeenCalled();
  });

  it('deletes a tag that nothing points at', async () => {
    const { service, tags } = build({ aliases: [] });

    await service.remove(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c');

    expect(tags.remove).toHaveBeenCalledTimes(1);
  });

  it('deletes a free-form tag that nothing points at', async () => {
    const { service, tags } = build({
      aliases: [],
      articles: 12,
      tag: { kind: 'freeform', is_canonical: false },
    });

    await service.remove(user, '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c');

    expect(tags.remove).toHaveBeenCalledTimes(1);
  });
});
