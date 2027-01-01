import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { SEARCH_DEFAULTS } from '../../shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { SearchController } from './search.controller';
import type { SearchService } from './search.service';

/**
 * The bounds on a search.
 *
 * Neither the query nor the tag list was bounded by anything but the URL,
 * and both are paid for per row the database examines: a long query is a
 * tsquery built from every word in it, and each tag is resolved to an id
 * and joined in. What is under test is that the request is refused at the
 * boundary, with a 400, rather than being passed to Postgres.
 *
 * The page is bounded too, for the same reason: it is one of the things
 * about a search that the caller would otherwise get to choose without
 * limit. How often a search may be made is bounded too, but by the
 * throttle guard rather than by the controller, so it is tested in
 * `common/throttle.spec.ts`.
 */

const user: AuthenticatedUser = {
  id: '00000000-0000-4000-8000-000000000001',
  keycloakSub: 'test',
  email: 'test@iqz.test',
  displayName: 'Test',
  role: 'developer',
  clientIds: [],
};

/**
 * A curator, who holds the whole knowledge base.
 *
 * The secret articles are a filter for a curator and for nobody else, so
 * the two have to be told apart.
 */
const curator: AuthenticatedUser = {
  ...user,
  role: 'editor',
};

function controllerWithStub() {
  const search = { search: vi.fn().mockResolvedValue({}) };
  const controller = new SearchController(search as unknown as SearchService);
  return { controller, search };
}

describe('the length of a search query', () => {
  it('accepts a query at the limit', async () => {
    const { controller, search } = controllerWithStub();
    const q = 'a'.repeat(SEARCH_DEFAULTS.maxQueryLength);

    await controller.query(user, q);

    expect(search.search).toHaveBeenCalledWith(user, expect.objectContaining({ query: q }));
  });

  it('rejects a query over the limit', async () => {
    const { controller, search } = controllerWithStub();

    await expect(
      controller.query(user, 'a'.repeat(SEARCH_DEFAULTS.maxQueryLength + 1)),
    ).rejects.toThrow(BadRequestException);
    expect(search.search).not.toHaveBeenCalled();
  });
});

describe('the number of tags in a search', () => {
  it('accepts the limit', async () => {
    const { controller, search } = controllerWithStub();
    const slugs = Array.from({ length: SEARCH_DEFAULTS.maxTags }, (_, i) => `tag-${i}`);

    await controller.query(user, 'pool', undefined, undefined, slugs.join(','));

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ filters: expect.objectContaining({ tags: slugs }) }),
    );
  });

  it('rejects more than the limit', async () => {
    const { controller, search } = controllerWithStub();
    const slugs = Array.from({ length: SEARCH_DEFAULTS.maxTags + 1 }, (_, i) => `tag-${i}`);

    await expect(
      controller.query(user, 'pool', undefined, undefined, slugs.join(',')),
    ).rejects.toThrow(BadRequestException);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('counts only the tags that are not empty', async () => {
    const { controller, search } = controllerWithStub();
    const slugs = Array.from({ length: SEARCH_DEFAULTS.maxTags }, (_, i) => `tag-${i}`);

    // One more entry than the limit, but it is blank, so it is not a tag.
    await controller.query(user, 'pool', undefined, undefined, [...slugs, '  '].join(','));

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ filters: expect.objectContaining({ tags: slugs }) }),
    );
  });
});

describe('the shape of a tag in a search', () => {
  it('accepts a tag slug', async () => {
    const { controller, search } = controllerWithStub();

    await controller.query(user, 'pool', undefined, undefined, 'spring-boot,postgresql');

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({
        filters: expect.objectContaining({ tags: ['spring-boot', 'postgresql'] }),
      }),
    );
  });

  it('rejects a tag that is not a slug', async () => {
    const { controller, search } = controllerWithStub();

    // A slug is made by `slugify`: lowercase letters and digits joined by
    // single dashes. Anything else is not naming a tag.
    await expect(
      controller.query(user, 'pool', undefined, undefined, 'Spring Boot'),
    ).rejects.toThrow(BadRequestException);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('rejects a tag that carries a character a slug cannot', async () => {
    const { controller, search } = controllerWithStub();

    await expect(
      controller.query(user, 'pool', undefined, undefined, 'spring_boot'),
    ).rejects.toThrow(BadRequestException);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('rejects a tag that is longer than a slug may be', async () => {
    const { controller, search } = controllerWithStub();
    const slug = 'a'.repeat(SEARCH_DEFAULTS.maxTagSlugLength + 1);

    await expect(
      controller.query(user, 'pool', undefined, undefined, slug),
    ).rejects.toThrow(BadRequestException);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('says which tag it refused', async () => {
    const { controller } = controllerWithStub();

    await expect(
      controller.query(user, 'pool', undefined, undefined, 'Spring Boot'),
    ).rejects.toThrow(/Spring Boot/);
  });

  it('does not put a long tag back into the message', async () => {
    const { controller } = controllerWithStub();
    const slug = 'a'.repeat(SEARCH_DEFAULTS.maxTagSlugLength + 1);

    // The message is not the thing that was refused: a tag of eight
    // kilobytes would make the refusal as long as the tag.
    await expect(
      controller.query(user, 'pool', undefined, undefined, slug),
    ).rejects.toThrow(/must be at most/);
  });

  it('still drops the empty entries', async () => {
    const { controller, search } = controllerWithStub();

    await controller.query(user, 'pool', undefined, undefined, 'spring-boot,,postgresql');

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({
        filters: expect.objectContaining({ tags: ['spring-boot', 'postgresql'] }),
      }),
    );
  });
});

describe('the status of a search', () => {
  it('accepts a status a search reads', async () => {
    const { controller, search } = controllerWithStub();

    await controller.query(user, 'pool', undefined, undefined, undefined, undefined, 'outdated');

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ filters: expect.objectContaining({ status: 'outdated' }) }),
    );
  });

  it('rejects a status a search does not read', async () => {
    const { controller, search } = controllerWithStub();

    // A draft is not in a search, so asking for one is a mistake rather
    // than a search that finds nothing.
    await expect(
      controller.query(user, 'pool', undefined, undefined, undefined, undefined, 'draft'),
    ).rejects.toThrow(BadRequestException);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('rejects a status that is not one at all', async () => {
    const { controller, search } = controllerWithStub();

    // Left unchecked this reaches Postgres as an enum cast and comes back
    // as a 500 for something the caller got wrong.
    await expect(
      controller.query(user, 'pool', undefined, undefined, undefined, undefined, 'out of date'),
    ).rejects.toThrow(BadRequestException);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('says which statuses it reads', async () => {
    const { controller } = controllerWithStub();

    await expect(
      controller.query(user, 'pool', undefined, undefined, undefined, undefined, 'draft'),
    ).rejects.toThrow(/published, outdated/);
  });

  it('leaves the filter out when no status was asked for', async () => {
    const { controller, search } = controllerWithStub();

    await controller.query(user, 'pool');

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ filters: expect.objectContaining({ status: undefined }) }),
    );
  });
});

describe('the classification of a search', () => {
  it('accepts a classification a filter may name', async () => {
    const { controller, search } = controllerWithStub();

    await controller.query(
      user,
      'pool',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'client_internal',
    );

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({
        filters: expect.objectContaining({ classification: 'client_internal' }),
      }),
    );
  });

  it('refuses the secret classification to a developer', async () => {
    const { controller, search } = controllerWithStub();

    // A secret article is discoverable by a curator and by its own
    // author, and a developer who is not the author may not have it. The
    // refusal says so, where an empty page would say nothing.
    await expect(
      controller.query(
        user,
        'pool',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'secret',
      ),
    ).rejects.toThrow(BadRequestException);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('lets a curator filter by the secret classification', async () => {
    const { controller, search } = controllerWithStub();

    // A curator holds the whole knowledge base, the secret articles in it
    // included: a secret article a curator cannot find is one nobody has
    // looked at.
    await controller.query(
      curator,
      'pool',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'secret',
    );

    expect(search.search).toHaveBeenCalledWith(
      curator,
      expect.objectContaining({
        filters: expect.objectContaining({ classification: 'secret' }),
      }),
    );
  });

  it('says why the secret classification cannot be filtered by', async () => {
    const { controller } = controllerWithStub();

    await expect(
      controller.query(
        user,
        'pool',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'secret',
      ),
    ).rejects.toThrow(/secret/);
  });

  it('refuses a classification that is not one at all', async () => {
    const { controller, search } = controllerWithStub();

    // Left unchecked this reaches Postgres as an enum cast and comes back
    // as a 500 for something the caller got wrong.
    await expect(
      controller.query(
        user,
        'pool',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'general',
      ),
    ).rejects.toThrow(BadRequestException);
    expect(search.search).not.toHaveBeenCalled();
  });

  it('leaves the filter out when no classification was asked for', async () => {
    const { controller, search } = controllerWithStub();

    await controller.query(user, 'pool');

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({
        filters: expect.objectContaining({ classification: undefined }),
      }),
    );
  });
});

describe('the depth of a search', () => {
  it('asks for the page that was asked for', async () => {
    const { controller, search } = controllerWithStub();

    await controller.query(user, 'pool', undefined, undefined, undefined, '3');

    expect(search.search).toHaveBeenCalledWith(user, expect.objectContaining({ page: 3 }));
  });

  it('does not walk past the deepest page it will answer', async () => {
    const { controller, search } = controllerWithStub();

    // A page past the ceiling is a page the server is not going to walk
    // to: the offset is multiplied by the page size, so the cost of the
    // request grows with the number the caller chose.
    await controller.query(user, 'pool', undefined, undefined, undefined, '100000');

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ page: SEARCH_DEFAULTS.maxPage }),
    );
  });

  it('refuses a page number that is not a number', async () => {
    const { controller, search } = controllerWithStub();

    // `page=1e308` multiplied by the page size is `Infinity`, which
    // Postgres rejects. It is a page the server will not answer.
    await controller.query(user, 'pool', undefined, undefined, undefined, '1e308');

    expect(search.search).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ page: SEARCH_DEFAULTS.maxPage }),
    );
  });
});
