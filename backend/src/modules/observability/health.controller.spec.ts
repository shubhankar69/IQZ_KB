import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { PinoLogger } from 'nestjs-pino';
import type { Response } from 'express';
import type { MetricsService } from '../../common/metrics/metrics.service';
import { RecordingAdapterFactory } from '../../common/testing/prisma-recorder';
import { fakeLogger } from '../../common/testing/log-doubles';
import { HealthController } from './health.controller';

/**
 * The readiness check.
 *
 * It used to swallow the database error and answer `200` with
 * `degraded`, which meant an unreachable database was invisible: the
 * orchestrator kept sending work to a process that could not do it, and
 * the outage left no trace at all.
 *
 * What is under test is that a failure is now three things: a status the
 * caller can act on, a record, and a counter.
 */

/**
 * A database that answers the way the test says it does.
 *
 * The probe is a raw query on the Prisma client, so the client is the
 * thing the test has to shape: a `$queryRaw` that answers or refuses
 * the way the test says it does.
 */
function databaseThat(query: () => Promise<unknown>): PrismaClient {
  return {
    $queryRaw: async () => query(),
  } as unknown as PrismaClient;
}

function responseStub() {
  const response = {
    status: vi.fn(),
    json: vi.fn(),
  };

  response.status.mockReturnValue(response);

  return response;
}

function build(query: () => Promise<unknown>) {
  const error = vi.fn();
  const increment = vi.fn();

  const logger = { error, info: vi.fn(), warn: vi.fn() } as unknown as PinoLogger;
  const metrics = { increment } as unknown as MetricsService;

  const controller = new HealthController(databaseThat(query), logger, metrics);
  const response = responseStub();

  return { controller, error, increment, metrics, response };
}

describe('the readiness check', () => {
  it('answers that the service is ready when the database can be reached', async () => {
    const { controller, response, error, increment } = build(async () => ({ rows: [] }));

    await controller.ready(response as unknown as Response);

    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith({ status: 'ok' });
    expect(error).not.toHaveBeenCalled();
    expect(increment).not.toHaveBeenCalled();
  });

  /**
   * The probe is the simplest question there is, because a readiness
   * check that runs a statement the database has to plan is a readiness
   * check that fails when the database is busy rather than when it is
   * down.
   */
  it('asks the database the simplest question there is', async () => {
    const recorder = new RecordingAdapterFactory();
    const db = new PrismaClient({ adapter: recorder });

    const controller = new HealthController(
      db,
      fakeLogger(),
      { increment: vi.fn() } as unknown as MetricsService,
    );

    await controller.ready(responseStub() as unknown as Response);

    expect(recorder.compiled).toEqual(['select 1']);
  });

  it('answers that the service is not ready when the database cannot be reached', async () => {
    const error = Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });

    const { controller, response } = build(async () => {
      throw error;
    });

    await controller.ready(response as unknown as Response);

    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json).toHaveBeenCalledWith({ status: 'degraded' });
  });

  it('writes the failure down, so the outage is not invisible', async () => {
    const error = Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });

    const { controller, response, error: written } = build(async () => {
      throw error;
    });

    await controller.ready(response as unknown as Response);

    expect(written).toHaveBeenCalledTimes(1);
    expect(written).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'health.readiness_failed',
        outcome: 'error',
        reason: 'database_unreachable',
        code: 'ECONNREFUSED',
      }),
    );
  });

  it('counts the failure, so it can be alerted on', async () => {
    const { controller, response, increment } = build(async () => {
      throw new Error('connection refused');
    });

    await controller.ready(response as unknown as Response);

    expect(increment).toHaveBeenCalledWith(
      'iqz_health_readiness_failures_total',
      { reason: 'database_unreachable' },
    );
  });

  it('says a timeout apart from a database that refused', async () => {
    vi.useFakeTimers();

    try {
      const { controller, response, error: written, increment } = build(
        () => new Promise(() => {}),
      );

      const answered = controller.ready(response as unknown as Response);

      await vi.advanceTimersByTimeAsync(5_000);
      await answered;

      expect(response.status).toHaveBeenCalledWith(503);
      expect(written).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'health.readiness_failed', reason: 'timeout' }),
      );
      expect(increment).toHaveBeenCalledWith(
        'iqz_health_readiness_failures_total',
        { reason: 'timeout' },
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the statement that failed out of the record', async () => {
    const error = Object.assign(new Error('relation does not exist'), {
      code: '42P01',
      internalQuery: 'select secret from credentials',
    });

    const { controller, response, error: written } = build(async () => {
      throw error;
    });

    await controller.ready(response as unknown as Response);

    const record = written.mock.calls[0][0] as Record<string, unknown>;

    expect(record.internalQuery).toBeUndefined();
    expect(JSON.stringify(record)).not.toContain('credentials');
  });
});
