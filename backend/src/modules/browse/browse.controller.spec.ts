import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { BrowseController } from './browse.controller';
import type { BrowseService } from './browse.service';

/**
 * The ids on a browse filter.
 *
 * The rule under test is that an id that is not a uuid is refused at the
 * edge. Both ids are compared against uuid columns, so a value that is
 * not one is an error inside Postgres rather than a bad request: a 500 for
 * something the caller got wrong.
 */

const user: AuthenticatedUser = {
  id: '00000000-0000-4000-8000-000000000001',
  keycloakSub: 'test',
  email: 'test@iqz.test',
  displayName: 'Test',
  role: 'developer',
  clientIds: [],
};

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';

function controllerWithStub() {
  const browse = { articles: vi.fn().mockResolvedValue([]) };
  const controller = new BrowseController(browse as unknown as BrowseService);
  return { controller, browse };
}

describe('the ids of a browse filter', () => {
  it('accepts a uuid client', async () => {
    const { controller, browse } = controllerWithStub();

    await controller.articles(user, undefined, CLIENT_ID);

    expect(browse.articles).toHaveBeenCalledWith(
      user,
      { projectId: undefined, clientId: CLIENT_ID },
      expect.any(Number),
      expect.any(Number),
    );
  });

  it('accepts a uuid project', async () => {
    const { controller, browse } = controllerWithStub();

    await controller.articles(user, PROJECT_ID);

    expect(browse.articles).toHaveBeenCalledWith(
      user,
      { projectId: PROJECT_ID, clientId: undefined },
      expect.any(Number),
      expect.any(Number),
    );
  });

  it('refuses a client that is not a uuid', async () => {
    const { controller, browse } = controllerWithStub();

    await expect(controller.articles(user, undefined, 'not-a-uuid')).rejects.toThrow(
      BadRequestException,
    );
    expect(browse.articles).not.toHaveBeenCalled();
  });

  it('refuses a project that is not a uuid', async () => {
    const { controller, browse } = controllerWithStub();

    await expect(controller.articles(user, 'not-a-uuid')).rejects.toThrow(
      BadRequestException,
    );
    expect(browse.articles).not.toHaveBeenCalled();
  });

  /**
   * An empty value is not a uuid either.
   *
   * `?clientId=` arrives as the empty string, which is falsy, so the
   * guard used to let it through and the empty string went to the
   * database as the value of a uuid column. Postgres answered
   * `22P02`, and the caller was told the server was broken.
   */
  it('refuses an empty client id rather than passing it to the database', async () => {
    const { controller, browse } = controllerWithStub();

    await expect(controller.articles(user, undefined, '')).rejects.toThrow(
      BadRequestException,
    );
    expect(browse.articles).not.toHaveBeenCalled();
  });

  it('refuses an empty project id rather than passing it to the database', async () => {
    const { controller, browse } = controllerWithStub();

    await expect(controller.articles(user, '')).rejects.toThrow(BadRequestException);
    expect(browse.articles).not.toHaveBeenCalled();
  });

  it('names the id that was not a uuid', async () => {
    const { controller } = controllerWithStub();

    await expect(controller.articles(user, 'not-a-uuid')).rejects.toThrow(
      '"projectId" must be a uuid.',
    );
  });

  it('asks for the articles of no client at all when neither id is given', async () => {
    const { controller, browse } = controllerWithStub();

    await controller.articles(user);

    expect(browse.articles).toHaveBeenCalledWith(
      user,
      { projectId: undefined, clientId: undefined },
      expect.any(Number),
      expect.any(Number),
    );
  });
});
