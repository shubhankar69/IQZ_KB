import { Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { AuditService } from '../db/audit.service';
import { MetricsService } from './metrics/metrics.service';
import { currentRequestId } from './logging/request-context';

/**
 * The security events.
 *
 * These are the events the OWASP logging guidance asks for and that the
 * log did not carry at all: who signed in, who was refused, what was
 * rate limited, and who read the record.
 *
 * The names are the audit vocabulary's names, so that the two agree: an
 * event written here and an event written by a service are the same
 * kind of thing, and the admin console filters them with one list.
 */
const SECURITY_EVENTS = [
  'auth.login',
  'auth.login_failed',
  'auth.logout',
  'auth.denied',
  'ratelimit.exceeded',
  'audit.read',
] as const;

type SecurityEventName = (typeof SECURITY_EVENTS)[number];

/**
 * The events that are written to the audit log as well as to the log.
 *
 * Two destinations, two purposes. The log is where a detection lives: it
 * is watched, it is alerted on, and it is written whether the action
 * succeeded or not. The audit log is where evidence lives: it cannot be
 * edited, and it is read by people who have to be able to say what
 * happened.
 *
 * So the events that are evidence go to both, and the events that are
 * volume go to the log alone. A sign-in and a sign-out are rare and are
 * evidence. A refusal is evidence too, but a refused request can be
 * produced in bulk, and a table that a caller can fill is not a record.
 * A failed sign-in and a rate-limited request are volume by nature: they
 * are written because they matter when they happen, not because they
 * accumulate.
 */
const DURABLE_EVENTS = new Set<SecurityEventName>([
  'auth.login',
  'auth.logout',
  'auth.denied',
  'audit.read',
]);

/**
 * How many durable refusals one caller may write in a minute.
 *
 * A refusal is written to the audit log because it is evidence, and
 * evidence that a caller can produce in bulk stops being evidence. The
 * cap is per caller and generous enough that a person who has the wrong
 * role and is trying the right thing does not run into it, and tight
 * enough that a script does not fill the table.
 *
 * The refusals that the cap turns away are not lost: they are counted,
 * and the count is written to the log, which is where a volume event
 * belongs.
 */
const DURABLE_REFUSALS_PER_MINUTE = 10;
const DURABLE_WINDOW_MS = 60_000;

/**
 * A security event.
 */
interface SecurityEvent {
  /** What happened. */
  event: SecurityEventName;
  /** Whether it was allowed, and how it ended. */
  outcome: 'success' | 'denied' | 'failure';
  /** The principal, when there is one. */
  actorId?: string | null;
  /** Why it happened, in the vocabulary of the event. */
  reason?: string;
  /** Where the request came from. */
  sourceIp?: string | null;
  /** The route, as a template. */
  route?: string;
  /** The method. */
  method?: string;
  /** The roles that would have been allowed. */
  requiredRoles?: string[];
  /** The bucket that filled, for a rate-limited request. */
  bucket?: string;
  /** What the request was counted against, by kind. */
  tracker?: string;
  /** The limit that was reached. */
  limit?: number;
  /** The window the limit is counted over. */
  windowSeconds?: number;
  /** Anything else the event carries. */
  details?: Record<string, unknown>;
}

/**
 * A window of calls, counted.
 */
class CallWindow {
  private count = 0;
  private startedAt = 0;

  /**
   * Whether another call is allowed, and the count either way.
   */
  take(now: number): { allowed: boolean; count: number } {
    if (now - this.startedAt >= DURABLE_WINDOW_MS) {
      this.startedAt = now;
      this.count = 0;
    }

    this.count += 1;

    return { allowed: this.count <= DURABLE_REFUSALS_PER_MINUTE, count: this.count };
  }
}

/**
 * The security events.
 *
 * One service writes them, so that the two destinations cannot drift
 * apart and so that the rules about what goes where are in one place
 * rather than at each call site.
 *
 * Two rules it holds to:
 *
 *   - **A security event never fails the request.** The audit write is
 *     caught, and a write that failed is written to the log at the
 *     severity that says so. A sign-in that succeeded must not become an
 *     error because the audit table was busy.
 *   - **A security event never carries a secret.** There is no field on
 *     it for a token, a password or a cookie, and the reason is a code
 *     from a closed vocabulary rather than a message from somewhere else.
 */
@Injectable()
export class SecurityAuditLoggerService {
  private readonly refusalWindows = new Map<string, CallWindow>();

  constructor(
    private readonly logger: PinoLogger,
    private readonly audit: AuditService,
    private readonly metrics: MetricsService,
  ) {}

  /**
   * Record a security event.
   *
   * The log gets every event. The audit log gets the events that are
   * evidence, subject to the volume cap.
   */
  async record(event: SecurityEvent): Promise<void> {
    const requestId = currentRequestId() ?? null;

    const fields = {
      type: 'security',
      event: event.event,
      outcome: event.outcome,
      actor_id: event.actorId ?? null,
      reason: event.reason ?? null,
      source_ip: event.sourceIp ?? null,
      route: event.route ?? null,
      method: event.method ?? null,
      required_roles: event.requiredRoles ?? null,
      bucket: event.bucket ?? null,
      tracker: event.tracker ?? null,
      limit: event.limit ?? null,
      window_seconds: event.windowSeconds ?? null,
      ...(event.details ?? {}),
    };

    /**
     * The log.
     *
     * A refusal is written at `warn` and a success at `info`, so that a
     * deployment watching for refusals does not have to read them out
     * of a level that also carries everything else.
     */
    if (event.outcome === 'success') {
      this.logger.info(fields);
    } else {
      this.logger.warn(fields);
    }

    /**
     * The counter.
     *
     * One series for each security event, by event and by outcome. The
     * two labels come from closed vocabularies, so the number of series
     * is bounded however many requests are made: six events and three
     * outcomes.
     *
     * Every event is counted, including the ones that are not evidence
     * and are not written to the audit log, because the counter says
     * what the service saw rather than what it kept.
     */
    this.metrics.increment('iqz_security_events_total', {
      event: event.event,
      outcome: event.outcome,
    });

    if (!DURABLE_EVENTS.has(event.event)) return;

    if (!this.mayWriteDurably(event)) return;

    /**
     * The write.
     *
     * It goes through the safe path, so a failure is written down and
     * counted rather than raised: the request does not fail with it. A
     * sign-in that worked is a sign-in that worked, and a security event
     * that was not recorded is a hole in the evidence that somebody has
     * to be able to see.
     *
     * The rule is in one place, in `AuditService.recordSafely`, because
     * the business actions write their rows through the same path and
     * the failure of those matters in the same way.
     */
    await this.audit.recordSafely(
      event.actorId ?? null,
      event.event as 'auth.login' | 'auth.logout' | 'auth.denied' | 'audit.read',
      entityTypeFor(event.event),
      event.actorId ?? null,
      this.metaFor(event, requestId),
    );
  }

  /**
   * Whether one more durable refusal may be written.
   *
   * The window is per caller, so one caller in a flood does not silence
   * the record for everyone else.
   */
  private mayWriteDurably(event: SecurityEvent): boolean {
    if (event.outcome === 'success') return true;

    const key = event.actorId ?? event.sourceIp ?? 'unknown';
    const window = this.refusalWindows.get(key) ?? new CallWindow();
    this.refusalWindows.set(key, window);

    const { allowed, count } = window.take(Date.now());

    if (allowed) return true;

    /**
     * The refusals that the cap turned away are counted and the count
     * is written once per window. The log is where a volume belongs,
     * and a count is the honest summary of a flood.
     */
    if (count === DURABLE_REFUSALS_PER_MINUTE + 1) {
      this.logger.warn({
        type: 'security',
        event: 'audit.write_suppressed',
        outcome: 'denied',
        audit_event: event.event,
        subject: key,
        limit: DURABLE_REFUSALS_PER_MINUTE,
        window_seconds: DURABLE_WINDOW_MS / 1000,
        request_id: currentRequestId() ?? null,
      });
    }

    /**
     * The counter.
     *
     * Every refusal that was turned away is counted, not only the one
     * the log writes about, so the counter says how many were kept out
     * of the evidence rather than how many times the log mentioned it.
     */
    this.metrics.increment('iqz_audit_writes_suppressed_total');

    return false;
  }

  /**
   * The metadata the audit row carries.
   */
  private metaFor(event: SecurityEvent, requestId: string | null): Record<string, unknown> {
    return {
      outcome: event.outcome,
      reason: event.reason ?? null,
      source_ip: event.sourceIp ?? null,
      route: event.route ?? null,
      method: event.method ?? null,
      required_roles: event.requiredRoles ?? null,
      bucket: event.bucket ?? null,
      tracker: event.tracker ?? null,
      limit: event.limit ?? null,
      window_seconds: event.windowSeconds ?? null,
      request_id: requestId,
      ...(event.details ?? {}),
    };
  }
}

/**
 * The kind of thing an event points at.
 *
 * A sign-in and a sign-out are about a session. A refusal is about a
 * person, and a read of the audit log is about the person who read it.
 */
function entityTypeFor(event: SecurityEventName): 'session' | 'user' {
  return event === 'auth.login' || event === 'auth.logout' ? 'session' : 'user';
}
