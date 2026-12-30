import type { PinoLogger } from 'nestjs-pino';
import type { SecurityAuditLoggerService } from '../security-audit-logger.service';
import type { MetricsService } from '../metrics/metrics.service';

/**
 * The doubles the tests use for the things that write to the log.
 *
 * Every service that logs takes a logger, and every guard that refuses
 * takes the security events, so every test that builds one of them has
 * to say what to do with the log. This is what it says: nowhere.
 *
 * The doubles are plain functions rather than mocks so that they need
 * no test framework of their own and can be used from a test that does
 * not want to assert on the log.
 */

/**
 * A logger that writes nowhere.
 */
export function fakeLogger(): PinoLogger {
  return {
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    fatal: () => {},
  } as unknown as PinoLogger;
}

/**
 * The security events, written nowhere.
 */
export function fakeSecurityAudit(): SecurityAuditLoggerService {
  return {
    record: async () => {},
  } as unknown as SecurityAuditLoggerService;
}

/**
 * The counters, counted nowhere.
 */
export function fakeMetrics(): MetricsService {
  return {
    increment: () => {},
    observeDuration: () => {},
    render: () => '',
  } as unknown as MetricsService;
}
