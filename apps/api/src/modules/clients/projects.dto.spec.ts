import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  PROJECT_MAX_TECH_STACK,
  PROJECT_STATUSES,
  PROJECT_TECH_STACK_MAX_LENGTH,
} from '@iqz-kb/shared';
import { CreateProjectDto, UpdateProjectDto } from './projects.dto';

/**
 * The project DTOs.
 *
 * The rules under test are the two kinds of bound a project needs: the
 * length of its text fields, and the vocabulary its status comes from. A
 * status that is any string is a state nobody knows how to read, and a
 * name that is any length is a name that does not fit anywhere else.
 */

async function errorsFor(dto: new () => object, payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(dto, payload));
  return errors.map((error) => error.property);
}

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';

describe('creating a project', () => {
  it('accepts a project', async () => {
    expect(
      await errorsFor(CreateProjectDto, {
        clientId: CLIENT_ID,
        slug: 'checkout',
        name: 'Checkout',
        status: 'active',
      }),
    ).toEqual([]);
  });

  it('accepts every status in the vocabulary', async () => {
    for (const status of PROJECT_STATUSES) {
      expect(
        await errorsFor(CreateProjectDto, {
          clientId: CLIENT_ID,
          slug: 'checkout',
          name: 'Checkout',
          status,
        }),
      ).toEqual([]);
    }
  });

  it('refuses a status that is not in the vocabulary', async () => {
    expect(
      await errorsFor(CreateProjectDto, {
        clientId: CLIENT_ID,
        slug: 'checkout',
        name: 'Checkout',
        status: 'half-done',
      }),
    ).toContain('status');
  });

  it('refuses a slug that is too long', async () => {
    expect(
      await errorsFor(CreateProjectDto, {
        clientId: CLIENT_ID,
        slug: 'a'.repeat(81),
        name: 'Checkout',
      }),
    ).toContain('slug');
  });

  it('refuses a name that is too long', async () => {
    expect(
      await errorsFor(CreateProjectDto, {
        clientId: CLIENT_ID,
        slug: 'checkout',
        name: 'a'.repeat(161),
      }),
    ).toContain('name');
  });

  it('refuses a tech stack that is too long', async () => {
    expect(
      await errorsFor(CreateProjectDto, {
        clientId: CLIENT_ID,
        slug: 'checkout',
        name: 'Checkout',
        techStack: Array.from({ length: PROJECT_MAX_TECH_STACK + 1 }, (_, i) => `tech-${i}`),
      }),
    ).toContain('techStack');
  });

  it('refuses a technology that is too long', async () => {
    expect(
      await errorsFor(CreateProjectDto, {
        clientId: CLIENT_ID,
        slug: 'checkout',
        name: 'Checkout',
        techStack: ['a'.repeat(PROJECT_TECH_STACK_MAX_LENGTH + 1)],
      }),
    ).toContain('techStack');
  });
});

describe('editing a project', () => {
  it('accepts a status in the vocabulary', async () => {
    expect(await errorsFor(UpdateProjectDto, { status: 'retired' })).toEqual([]);
  });

  it('refuses a status that is not in the vocabulary', async () => {
    expect(await errorsFor(UpdateProjectDto, { status: 'half-done' })).toContain('status');
  });

  it('refuses a name that is too long', async () => {
    expect(await errorsFor(UpdateProjectDto, { name: 'a'.repeat(161) })).toContain('name');
  });
});
