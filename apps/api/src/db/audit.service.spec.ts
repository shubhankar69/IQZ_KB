import { describe, expect, it, vi } from 'vitest';
import { AuditService } from './audit.service';
import type { Kysely } from 'kysely';
import type { Database } from './types';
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
 * A database whose insert fails.
 */
function failingDatabase(): Kysely<Database> {
  return {
    insertInto: () => ({
      values: () => ({
        execute: async () => {
          throw new Error('the audit table is busy');
        },
      }),
    }),
  } as unknown as Kysely<Database>;
}

/**
 * A database that accepts the insert.
 */
function workingDatabase(): Kysely<Database> {
  return {
    insertInto: () => ({
      values: () => ({ execute: async () => undefined }),
    }),
  } as unknown as Kysely<Database>;
}

function build(db: Kysely<Database>) {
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
    const { service } = build(workingDatabase());

    await expect(
      service.record('actor-1', 'article.publish', 'article', 'article-1'),
    ).resolves.toBeUndefined();
  });

  it('lets a failure through, because the caller may need to know', async () => {
    const { service } = build(failingDatabase());

    await expect(
      service.record('actor-1', 'article.publish', 'article', 'article-1'),
    ).rejects.toThrow('the audit table is busy');
  });
});

describe('recording an action safely', () => {
  it('writes the row', async () => {
    const { service } = build(workingDatabase());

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
    const { service } = build(failingDatabase());

    const written = await service.recordSafely(
      'actor-1',
      'article.publish',
      'article',
      'article-1',
    );

    expect(written).toBe(false);
  });

  it('writes the failure down, with the action that was not written', async () => {
    const { service, logger } = build(failingDatabase());

    await service.recordSafely('actor-1', 'article.publish', 'article', 'article-1');

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect((logger.error as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'audit.write_failed',
      audit_event: 'article.publish',
      actor_id: 'actor-1',
    });
  });

  it('counts the failure, so a deployment can watch it', async () => {
    const { service, metrics } = build(failingDatabase());

    await service.recordSafely('actor-1', 'article.publish', 'article', 'article-1');

    expect(metrics.render()).toContain('iqz_audit_write_failures_total 1');
  });
});
