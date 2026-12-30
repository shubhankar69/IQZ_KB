import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { AuditService } from './audit.service';
import type { PinoLogger } from 'nestjs-pino';
import { MetricsService } from '../common/metrics/metrics.service';

/**
 * The audit write.
 *
 * The safe path exists because some actions are recorded on a path a
 * request cannot survive failing: the reconciliation that grants access
 * runs while the token is being resolved. A busy audit table must not
 * take every sign-in down with it, and the failure must not be silent
 * either, because a row that was not written is a hole in the evidence.
 */

/**
 * A database whose audit write fails.
 *
 * The two writes are told apart, because the difference between them is
 * the rule this file guards: `create` asks for the row it wrote back,
 * and the read policy on `audit_log` admits administrators only, so an
 * insert that asked for the id back would fail for every caller who is
 * not one. `createMany` asks for nothing.
 */
function failingDatabase() {
  const createMany = vi.fn(async () => {
    throw new Error('the audit table is busy');
  });

  const create = vi.fn(async () => {
    throw new Error('the audit write asked for the row back');
  });

  return {
    db: { audit_log: { createMany, create } } as unknown as PrismaClient,
    createMany,
    create,
  };
}

/**
 * A database that accepts the write.
 */
function workingDatabase() {
  const createMany = vi.fn(async () => ({ count: 1 }));

  const create = vi.fn(async () => ({ id: 1n }));

  return {
    db: { audit_log: { createMany, create } } as unknown as PrismaClient,
    createMany,
    create,
  };
}

function build(db: PrismaClient) {
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
  } as unknown as PinoLogger;

  const metrics = new MetricsService();

  return { service: new AuditService(db, logger, metrics), logger, metrics };
}

describe('recording an action', () => {
  it('writes the row', async () => {
    const { service } = build(workingDatabase().db);

    await expect(
      service.record('actor-1', 'article.publish', 'article', 'article-1'),
    ).resolves.toBeUndefined();
  });

  /**
   * The rule: the insert does not return the row it wrote.
   *
   * `audit_log` has a read policy that admits administrators only, and
   * an `INSERT ... RETURNING` applies that policy to the row it
   * returns, so an insert that asked for the id back would fail for
   * every caller who is not an administrator. `create` is that insert,
   * and `createMany` is the one that asks for nothing.
   */
  it('writes the row without asking for it back', async () => {
    const { db, createMany, create } = workingDatabase();
    const { service } = build(db);

    await service.record('actor-1', 'article.publish', 'article', 'article-1');

    expect(createMany).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();

    // The row is the one that was asked for.
    expect(createMany).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actor_id: 'actor-1',
        action: 'article.publish',
        entity_type: 'article',
        entity_id: 'article-1',
      }),
    });
  });

  it('lets a failure through, because the caller may need to know', async () => {
    const { service } = build(failingDatabase().db);

    await expect(
      service.record('actor-1', 'article.publish', 'article', 'article-1'),
    ).rejects.toThrow('the audit table is busy');
  });
});

describe('recording an action safely', () => {
  it('writes the row', async () => {
    const { service } = build(workingDatabase().db);

    const written = await service.recordSafely(
      'actor-1',
      'article.publish',
      'article',
      'article-1',
    );

    expect(written).toBe(true);
  });

  /**
   * The failure is swallowed, so the caller carries on, and it is
   * written down, so the hole in the evidence is on the record.
   */
  it('never fails the caller over it', async () => {
    const { service } = build(failingDatabase().db);

    const written = await service.recordSafely(
      'actor-1',
      'article.publish',
      'article',
      'article-1',
    );

    expect(written).toBe(false);
  });

  it('writes the failure down, with the action that was not written', async () => {
    const { service, logger } = build(failingDatabase().db);

    await service.recordSafely('actor-1', 'article.publish', 'article', 'article-1');

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect((logger.error as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'audit.write_failed',
      audit_event: 'article.publish',
      actor_id: 'actor-1',
    });
  });

  it('counts the failure, so a deployment can watch it', async () => {
    const { service, metrics } = build(failingDatabase().db);

    await service.recordSafely('actor-1', 'article.publish', 'article', 'article-1');

    expect(metrics.render()).toContain('iqz_audit_write_failures_total 1');
  });
});
