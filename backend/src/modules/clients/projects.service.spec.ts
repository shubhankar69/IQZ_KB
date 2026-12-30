import { describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Making a project.
 *
 * A project's slug only has to be unique inside its client, and the
 * database says so with a code rather than a sentence. The service turns
 * that into a conflict the console can show.
 */

const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'dev@iqz.test',
  displayName: 'Dev User',
  role: 'admin',
  clientIds: [],
};

/** The error the driver raises when a unique index says no. */
const uniqueViolation = Object.assign(new Error('duplicate key value'), { code: '23505' });

function build(create: () => Promise<never>) {
  const projects = { create };
  const audit = { record: async () => {}, recordSafely: async () => {} };

  return new ProjectsService(projects as never, audit as never);
}

describe('making a project', () => {
  it('says so when the client already has a project with that slug', async () => {
    const service = build(async () => {
      throw uniqueViolation;
    });

    await expect(
      service.create(user, { clientId: 'c1', slug: 'checkout', name: 'Checkout' }),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.create(user, { clientId: 'c1', slug: 'checkout', name: 'Checkout' }),
    ).rejects.toThrow(/checkout/);
  });

  it('lets any other failure through as it is', async () => {
    const boom = new Error('the connection went away');
    const service = build(async () => {
      throw boom;
    });

    await expect(
      service.create(user, { clientId: 'c1', slug: 'checkout', name: 'Checkout' }),
    ).rejects.toBe(boom);
  });
});
