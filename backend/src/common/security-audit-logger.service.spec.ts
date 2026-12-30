import { describe, expect, it, vi } from 'vitest';
import { SecurityAuditLoggerService } from './security-audit-logger.service';
import { MetricsService } from './metrics/metrics.service';
import { AuditService } from '../db/audit.service';
import type { PinoLogger } from 'nestjs-pino';
import type { Kysely } from 'kysely';
import type { Database } from '../db/types';

/**
 * The security events.
 *
 * Two destinations and two purposes: the log is where a detection lives,
 * and the audit log is where evidence lives. The rules about which event
 * goes where, and what happens when a write fails, are the ones under
 * test here.
 */
function build() {
  const written: unknown[][] = [];

  const audit = {
    record: vi.fn(async (...args: unknown[]) => {
      written.push(args);
    }),
    recordSafely: vi.fn(async (...args: unknown[]) => {
      written.push(args);
    }),
  } as unknown as AuditService;

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
  } as unknown as PinoLogger;

  /**
   * The real counters rather than a double, because what is under test
   * is what a collector would read.
   */
  const metrics = new MetricsService();

  return {
    service: new SecurityAuditLoggerService(logger, audit, metrics),
    audit,
    logger,
    metrics,
    written,
  };
}

describe('the security events', () => {
  it('writes a refusal to the log', async () => {
    const { service, logger } = build();

    await service.record({
      event: 'auth.denied',
      outcome: 'denied',
      reason: 'role_not_permitted',
      actorId: 'u1',
    });

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect((logger.warn as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'auth.denied',
      outcome: 'denied',
      reason: 'role_not_permitted',
      actor_id: 'u1',
    });
  });

  it('writes a success to the log at the quieter level', async () => {
    const { service, logger } = build();

    await service.record({ event: 'auth.login', outcome: 'success', actorId: 'u1' });

    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('writes an event that is evidence to the audit log as well', async () => {
    const { service, audit } = build();

    await service.record({ event: 'auth.login', outcome: 'success', actorId: 'u1' });

    expect(audit.recordSafely).toHaveBeenCalledTimes(1);
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('u1');
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBe('auth.login');
  });

  it('does not write a failed sign-in to the audit log, which is volume', async () => {
    const { service, audit } = build();

    await service.record({ event: 'auth.login_failed', outcome: 'denied', reason: 'expired_token' });

    expect(audit.recordSafely).not.toHaveBeenCalled();
  });

  it('does not write a rate-limited request to the audit log', async () => {
    const { service, audit } = build();

    await service.record({ event: 'ratelimit.exceeded', outcome: 'denied', bucket: 'default' });

    expect(audit.recordSafely).not.toHaveBeenCalled();
  });

  /**
   * The write goes through the safe path, so a failure is written down
   * rather than raised. The failure handling itself is in the audit
   * service, and this test uses the real one against a database that
   * refuses the insert.
   */
  it('never lets a failed write fail the request', async () => {
    const { service } = build();

    const auditLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      trace: vi.fn(),
      fatal: vi.fn(),
    } as unknown as PinoLogger;

    (service as unknown as { audit: AuditService }).audit = new AuditService(
      {
        insertInto: () => ({
          values: () => ({
            execute: async () => {
              throw new Error('the audit table is busy');
            },
          }),
        }),
      } as unknown as Kysely<Database>,
      auditLogger,
      new MetricsService(),
    );

    await expect(
      service.record({ event: 'auth.login', outcome: 'success', actorId: 'u1' }),
    ).resolves.toBeUndefined();

    expect(auditLogger.error).toHaveBeenCalledTimes(1);
    expect((auditLogger.error as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'audit.write_failed',
      audit_event: 'auth.login',
    });
  });

  it('writes its rows through the safe path', async () => {
    const { service, audit } = build();

    await service.record({ event: 'auth.login', outcome: 'success', actorId: 'u1' });

    expect(audit.recordSafely).toHaveBeenCalledTimes(1);
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('does not put a secret on an event, because there is no field for one', async () => {
    const { service, logger } = build();

    await service.record({
      event: 'auth.login_failed',
      outcome: 'denied',
      reason: 'invalid_token',
    });

    const record = (logger.warn as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<
      string,
      unknown
    >;

    expect(Object.keys(record)).not.toContain('token');
    expect(Object.keys(record)).not.toContain('password');
    expect(Object.keys(record)).not.toContain('secret');
  });

  it('caps the refusals one caller may write, so a flood cannot fill the table', async () => {
    const { service, audit } = build();

    for (let i = 0; i < 15; i += 1) {
      await service.record({
        event: 'auth.denied',
        outcome: 'denied',
        reason: 'role_not_permitted',
        actorId: 'u1',
      });
    }

    const written = (audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls.length;

    expect(written).toBeLessThanOrEqual(10);
    expect(written).toBeGreaterThan(0);
  });

  it('counts the refusals it turned away rather than losing them', async () => {
    const { service, logger } = build();

    for (let i = 0; i < 12; i += 1) {
      await service.record({
        event: 'auth.denied',
        outcome: 'denied',
        reason: 'role_not_permitted',
        actorId: 'u1',
      });
    }

    const suppressed = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.filter(
      (call) => (call[0] as Record<string, unknown>).event === 'audit.write_suppressed',
    );

    expect(suppressed).toHaveLength(1);
  });

  it('counts one caller apart from another', async () => {
    const { service, audit } = build();

    for (let i = 0; i < 12; i += 1) {
      await service.record({
        event: 'auth.denied',
        outcome: 'denied',
        reason: 'role_not_permitted',
        actorId: 'u1',
      });
    }

    await service.record({
      event: 'auth.denied',
      outcome: 'denied',
      reason: 'role_not_permitted',
      actorId: 'u2',
    });

    const written = (audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls.length;

    expect(written).toBe(11);
  });
});

/**
 * The counters.
 *
 * A deployment watching for refusals watches a number rather than reads
 * a log, so the numbers have to be right.
 */
describe('the counters', () => {
  it('counts a security event by name and by outcome', async () => {
    const { service, metrics } = build();

    await service.record({ event: 'auth.login', outcome: 'success', actorId: 'u1' });
    await service.record({ event: 'auth.denied', outcome: 'denied', actorId: 'u1' });

    const rendered = metrics.render();

    expect(rendered).toContain('iqz_security_events_total{event="auth.login",outcome="success"} 1');
    expect(rendered).toContain('iqz_security_events_total{event="auth.denied",outcome="denied"} 1');
  });

  it('counts an event that is not evidence, because the counter says what was seen', async () => {
    const { service, metrics } = build();

    await service.record({
      event: 'auth.login_failed',
      outcome: 'denied',
      reason: 'expired_token',
    });

    expect(metrics.render()).toContain(
      'iqz_security_events_total{event="auth.login_failed",outcome="denied"} 1',
    );
  });

  it('counts every refusal the volume cap turned away', async () => {
    const { service, metrics } = build();

    for (let i = 0; i < 12; i += 1) {
      await service.record({
        event: 'auth.denied',
        outcome: 'denied',
        reason: 'role_not_permitted',
        actorId: 'u1',
      });
    }

    expect(metrics.render()).toContain('iqz_audit_writes_suppressed_total 2');
  });

  /**
   * The counter for a row that was not written is the audit service's,
   * because the failure handling is the audit service's. What matters
   * here is that the failure is counted at all.
   */
  it('counts an audit row that was not written', async () => {
    const { service } = build();

    const metrics = new MetricsService();

    (service as unknown as { audit: AuditService }).audit = new AuditService(
      {
        insertInto: () => ({
          values: () => ({
            execute: async () => {
              throw new Error('the audit table is busy');
            },
          }),
        }),
      } as unknown as Kysely<Database>,
      {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
        trace: vi.fn(),
        fatal: vi.fn(),
      } as unknown as PinoLogger,
      metrics,
    );

    await service.record({ event: 'auth.login', outcome: 'success', actorId: 'u1' });

    expect(metrics.render()).toContain('iqz_audit_write_failures_total 1');
  });

  it('keeps the number of series bounded, because the labels are closed', async () => {
    const { service, metrics } = build();

    await service.record({ event: 'auth.login', outcome: 'success', actorId: 'u1' });
    await service.record({ event: 'auth.logout', outcome: 'success', actorId: 'u1' });
    await service.record({ event: 'auth.denied', outcome: 'denied', actorId: 'u1' });
    await service.record({ event: 'audit.read', outcome: 'success', actorId: 'u1' });
    await service.record({
      event: 'auth.login_failed',
      outcome: 'denied',
      reason: 'expired_token',
    });
    await service.record({ event: 'ratelimit.exceeded', outcome: 'denied', actorId: 'u1' });

    const series = metrics
      .render()
      .split('\n')
      .filter((line) => line.startsWith('iqz_security_events_total'));

    expect(series).toHaveLength(6);
  });
});
