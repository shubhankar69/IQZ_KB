import { describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ClientsService } from './clients.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Making a client.
 *
 * The rule under test is the one the console depends on: a slug that is
 * already taken comes back as a conflict that says so, rather than as a
 * database error that reaches the console as a 500 and says nothing.
 */

const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'dev@iqz.test',
  displayName: 'Dev User',
  role: 'admin',
  clientIds: [],
};

/**
 * The error the database raises when a unique index says no.
 *
 * It arrives in the shape the adapter builds: a Prisma code, with the
 * SQLSTATE inside the driver's own error.
 */
const uniqueViolation = new Prisma.PrismaClientKnownRequestError(
  'Unique constraint failed on the constraint: `clients_slug_unique`',
  {
    code: 'P2002',
    clientVersion: '7.10.1',
    meta: {
      driverAdapterError: {
        cause: { kind: 'UniqueConstraintViolation', originalCode: '23505' },
      },
    },
  },
);

function build(create: () => Promise<never>) {
  const clients = { create };
  const projects = {};
  const audit = { record: async () => {}, recordSafely: async () => {} };

  return new ClientsService(clients as never, projects as never, audit as never);
}

describe('making a client', () => {
  it('says so when the slug is already taken', async () => {
    const service = build(async () => {
      throw uniqueViolation;
    });

    await expect(
      service.create(user, { slug: 'acme', name: 'Acme Again' }),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.create(user, { slug: 'acme', name: 'Acme Again' }),
    ).rejects.toThrow(/acme/);
  });

  it('lets any other failure through as it is', async () => {
    const boom = new Error('the connection went away');
    const service = build(async () => {
      throw boom;
    });

    await expect(service.create(user, { slug: 'acme', name: 'Acme' })).rejects.toBe(boom);
  });
});
