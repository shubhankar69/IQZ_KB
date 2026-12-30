import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Kysely, sql } from 'kysely';
import { PinoLogger } from 'nestjs-pino';
import type { Response } from 'express';
import type { Database } from '../../db/types';
import { Public } from '../../common/decorators/public.decorator';
import { describeDatabaseError } from '../../common/logging/sanitize';
import { MetricsService } from '../../common/metrics/metrics.service';
import { OVERALL_THROTTLER, ROUTE_THROTTLER, throttleLimit } from '../../common/throttle';
import { HealthStatusDto } from './observability.response';

/**
 * How long the readiness check waits for the database before it says
 * the service is not ready.
 *
 * A readiness check that hangs is worse than one that fails: a check
 * that hangs takes the caller down with it, and the caller is usually
 * the thing that is deciding whether to send it any more work.
 */
const READINESS_TIMEOUT_MS = 2_000;

/**
 * Why a readiness check failed.
 *
 * A closed list, because the reason is what an alert is written
 * against, and a reason that can be anything is a reason that cannot be
 * alerted on.
 *
 * The two are not the same outage. A database that cannot be reached is
 * the database; a check that timed out is the path to it, and that is
 * often the network or the pool rather than the server.
 */
type ReadinessReason = 'database_unreachable' | 'timeout';

/**
 * The error the timeout raises.
 *
 * It is a class rather than a message so that the check can tell a
 * timeout from a database that refused, and so that the reason reaches
 * the log as a name rather than as prose.
 */
class ReadinessTimeout extends Error {
  constructor() {
    super('the readiness check timed out');
    this.name = 'ReadinessTimeout';
  }
}

/**
 * The health of the service.
 *
 * The liveness route is public and says one thing: the process is
 * running. It touches nothing, because a liveness check that depends on
 * the database takes the whole fleet down when the database has a bad
 * minute.
 *
 * The readiness route is public as well, and it does depend on the
 * database, because a process that cannot reach the database cannot
 * serve anything and should be taken out of rotation before it is asked
 * to.
 *
 * Both routes are called by the deployment rather than by a caller, and
 * they have a rate limit of their own for that reason. A refusal here is
 * read as "not ready", so a fleet whose own probes had exhausted the
 * ordinary allowance would take itself out of rotation, which is the
 * wrong way round. The allowance is generous enough for a hundred
 * replicas probing every ten seconds, and it is a bound rather than no
 * bound, because the readiness route asks the database a question and a
 * public route that asks a question without limit is a way to keep the
 * connection pool busy.
 *
 * The overall bucket is skipped rather than given a share of it. The
 * health routes are the deployment's traffic and not a caller's, and the
 * callers behind the same address are the ones whose allowance it should
 * be.
 */
@ApiTags('health')
@Throttle({ [ROUTE_THROTTLER]: throttleLimit('health') })
@SkipThrottle({ [OVERALL_THROTTLER]: true })
@Controller('health')
export class HealthController {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly logger: PinoLogger,
    private readonly metrics: MetricsService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Liveness',
    description:
      'Says that the process is running. It touches nothing: a liveness ' +
      'check that depends on the database takes the whole fleet down when ' +
      'the database has a bad minute.\n\n' +
      'This route is public, and it is called by the deployment rather than ' +
      'by a caller.',
  })
  @ApiOkResponse({
    description: 'The process is running.',
    type: HealthStatusDto,
    example: { status: 'ok' },
  })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /**
   * Whether the service can serve.
   *
   * It answers `200` when the database can be reached and `503` when it
   * cannot, because a readiness answer that is `200` in every case is an
   * answer that says nothing: an orchestrator keeps sending work to a
   * process that cannot do the work, and the outage that follows leaves
   * no trace at all.
   *
   * So a failure is three things, and all three of them matter:
   *
   *   - **A status the caller can act on.** `503` is what says "do not
   *     send this process any more work".
   *   - **A record.** The failure is written to the log as
   *     `health.readiness_failed`, with the reason and the database
   *     error reduced to what may be written about it. An outage that
   *     leaves no trace cannot be read afterwards.
   *   - **A counter.** `iqz_health_readiness_failures_total`, by
   *     reason, so that a run of failures is an alert rather than a
   *     thing somebody notices in a graph.
   *
   * The body says `degraded` and nothing more. The reason is in the
   * log, and the log is not for the caller: the route is public, and a
   * public route that says which dependency is down is a map of the
   * service.
   */
  @Public()
  @Get('ready')
  @ApiOperation({
    summary: 'Readiness',
    description:
      'Says whether the service can serve. It depends on the database, ' +
      'because a process that cannot reach the database cannot serve ' +
      'anything and should be taken out of rotation before it is asked to.\n\n' +
      'The body says `degraded` and nothing more when the check fails: ' +
      'the route is public, and a public route that says which dependency ' +
      'is down is a map of the service. The reason is in the log.\n\n' +
      'This route is public, and it is called by the deployment rather than ' +
      'by a caller.',
  })
  @ApiOkResponse({
    description: 'The database can be reached.',
    type: HealthStatusDto,
    example: { status: 'ok' },
  })
  @ApiServiceUnavailableResponse({
    description:
      'The database cannot be reached, or the check timed out after two seconds.',
    type: HealthStatusDto,
    example: { status: 'degraded' },
  })
  async ready(@Res() response: Response): Promise<void> {
    try {
      await this.ping();
    } catch (error) {
      const reason: ReadinessReason =
        error instanceof ReadinessTimeout ? 'timeout' : 'database_unreachable';

      /**
       * The record.
       *
       * The database error is reduced before it is written: a database
       * error carries the statement that failed and the address of the
       * server, and neither belongs in a log.
       */
      this.logger.error({
        event: 'health.readiness_failed',
        outcome: 'error',
        reason,
        ...describeDatabaseError(error),
      });

      this.metrics.increment('iqz_health_readiness_failures_total', { reason });

      response.status(HttpStatus.SERVICE_UNAVAILABLE).json({ status: 'degraded' });

      return;
    }

    response.status(HttpStatus.OK).json({ status: 'ok' });
  }

  /**
   * One trip to the database, and not one that hangs.
   *
   * The query is the simplest one there is, because a readiness check
   * that runs a statement the database has to plan is a readiness check
   * that fails when the database is busy rather than when it is down.
   *
   * The timer is cleared either way. A timer left running would fire
   * after the query had answered, and its rejection would arrive with
   * nobody waiting for it.
   */
  private async ping(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ReadinessTimeout()), READINESS_TIMEOUT_MS);
      timer.unref();
    });

    try {
      await Promise.race([sql`select 1`.execute(this.db), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
