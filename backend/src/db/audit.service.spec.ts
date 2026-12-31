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
 * The write is a statement, and the statement is what the rules are
 * about: it must not ask for the row back, and it must not stamp the
 * row itself.
 */
function failingDatabase() {
  const executeRaw = vi.fn(async () => {
    throw new Error('the audit table is busy');
  });

  return {
    db: { $executeRaw: executeRaw } as unknown as PrismaClient,
    executeRaw,
  };
}

/**
 * A database that accepts the write.
 */
function workingDatabase() {
  const executeRaw = vi.fn(async () => 1);

  return {
    db: { $executeRaw: executeRaw } as unknown as PrismaClient,
    executeRaw,
  };
}

/** The SQL a recorded statement was given, with its placeholders in place. */
function statementOf(executeRaw: ReturnType<typeof vi.fn>): string {
  const strings = executeRaw.mock.calls[0][0] as string[];

  return strings.join('?').replace(/\s+/g, ' ').trim();
}

/** The values a recorded statement was given, in the order they appear. */
function valuesOf(executeRaw: ReturnType<typeof vi.fn>): unknown[] {
  return (executeRaw.mock.calls[0] as unknown[]).slice(1);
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
   * every caller who is not an administrator.
   */
  it('writes the row without asking for it back', async () => {
    const { db, executeRaw } = workingDatabase();
    const { service } = build(db);

    await service.record('actor-1', 'article.publish', 'article', 'article-1');

    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(statementOf(executeRaw)).not.toMatch(/returning/i);
  });

  /**
   * The rule: the database stamps the row, not the application.
   *
   * The trail is ordered by `created_at` and the retention cutoff is
   * computed against it, so the column has to carry the database's
   * clock rather than the clock of the host the application runs on.
   */
  it('leaves the timestamp to the database', async () => {
    const { db, executeRaw } = workingDatabase();
    const { service } = build(db);

    await service.record('actor-1', 'article.publish', 'article', 'article-1');

    expect(statementOf(executeRaw)).not.toMatch(/created_at/i);
  });

  it('writes the row that was asked for', async () => {
    const { db, executeRaw } = workingDatabase();
    const { service } = build(db);

    await service.record('actor-1', 'article.publish', 'article', 'article-1');

    expect(valuesOf(executeRaw)).toEqual([
      'actor-1',
      'article.publish',
      'article',
      'article-1',
      '{}',
    ]);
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
