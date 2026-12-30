import {
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { PinoLogger } from 'nestjs-pino';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/configuration';
import { describeError } from '../logging/sanitize';
import { routeOf } from '../logging/route';
import { isInsufficientPrivilege } from '../../db/postgres-errors';
import { RefusalException } from '../refusal';
import { SecurityAuditLoggerService } from '../security-audit-logger.service';
import type { RequestWithContext } from '../logging/request-context.middleware';

/**
 * The filter that catches everything.
 *
 * The framework's own filter is close to right: it answers the caller
 * with the right status and the right body, and it writes the errors it
 * does not recognise to the log. What it does not do is say *which*
 * request failed, or by whom, or how long it had been running, and it
 * writes the error object itself, stack and all.
 *
 * So the filter is replaced rather than added to. It does the same two
 * things the framework's does, and adds the third: one record, with the
 * request, the principal and the address on it, and with an error that
 * has been through the sanitiser.
 *
 * The four hundred family is not written here. A refusal that the
 * application meant to make has its own record, written where the refusal
 * happened, with the reason the refusal happened. Writing it again here
 * would give one refusal two records and say less about both.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    private readonly logger: PinoLogger,
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly security: SecurityAuditLoggerService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async catch(
    exception: unknown,
    host: Parameters<ExceptionFilter['catch']>[1],
  ): Promise<void> {
    const context = host.switchToHttp();
    const response = context.getResponse();
    const request = context.getRequest<RequestWithContext>();

    /**
     * A Row Level Security refusal is an authorization decision.
     *
     * The policies on the tables are the backstop for the access model,
     * and they refuse a write that the caller may not make with a
     * `42501`. That is the backstop working: the server is not broken,
     * the request was. Answered as a 500 it told the caller the service
     * had failed, and it put what is really an authorization decision
     * into the error log and the 500 counter.
     *
     * The translation is here rather than in each service because the
     * refusal can arrive on any write, and a rule that is written down
     * once is a rule that cannot be forgotten at one call site.
     */
    const privilegeRefused = isInsufficientPrivilege(exception);

    const status = privilegeRefused
      ? HttpStatus.FORBIDDEN
      : exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    /**
     * A refusal the application made itself.
     *
     * The guard writes its own refusals down, and so does the session
     * route, because the place that made the refusal knows why. A
     * refusal made inside a service is the same kind of answer and used
     * to leave only a status code on the record: a `403` with no reason,
     * on a log line that carried nothing else.
     *
     * The reason travels with the exception, and it is written down
     * here, where the request is, so the record carries the route and
     * the address as well as the reason.
     */
    if (exception instanceof RefusalException) {
      await this.security.record({
        event: 'auth.denied',
        outcome: 'denied',
        reason: exception.reason,
        actorId: request.user?.id ?? null,
        sourceIp: request.ip ?? null,
        route: routeOf(request),
        method: request.method,
      });
    }

    /**
     * A refusal the database made is a refusal too.
     *
     * Every refusal the application makes is written down, because the
     * place that made it knows why. The refusal the *policies* make is
     * the one that had no record: it arrives as a database error, it is
     * not a `RefusalException`, and it is not a 5xx either, so it reached
     * neither the audit trail nor the error log. A caller probing the
     * write policies produced 403s with no trace at all.
     */
    if (privilegeRefused) {
      await this.security.record({
        event: 'auth.denied',
        outcome: 'denied',
        reason: 'row_level_security',
        actorId: request.user?.id ?? null,
        sourceIp: request.ip ?? null,
        route: routeOf(request),
        method: request.method,
      });
    }

    /**
     * The record.
     *
     * Only for the errors the application did not expect. A refusal is
     * not an error: it is an answer, and the place that made it has
     * already written it down.
     */
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error({
        event: 'http.request_failed',
        outcome: 'error',
        status,
        method: request.method,
        route: routeOf(request),
        actor_id: request.user?.id ?? null,
        source_ip: request.ip ?? null,
        ...describeError(exception, { includeStack: this.config.nodeEnv !== 'production' }),
      });
    }

    const body = this.bodyFor(exception, status, privilegeRefused);

    if (!this.httpAdapterHost.httpAdapter.isHeadersSent(response)) {
      this.httpAdapterHost.httpAdapter.reply(response, body, status);
    } else {
      this.httpAdapterHost.httpAdapter.end(response);
    }
  }

  /**
   * The body, which is the framework's body.
   *
   * The framework's rule is that an exception whose response is an
   * object answers with that object, and one whose response is a string
   * answers with the status and the string. The same rule is applied
   * here, so that the filter changes what is written down and not what
   * is returned.
   */
  private bodyFor(exception: unknown, status: number, privilegeRefused = false): unknown {
    if (privilegeRefused) {
      return {
        statusCode: HttpStatus.FORBIDDEN,
        message: 'The database refused this write: the caller may not make it.',
      };
    }

    if (exception instanceof HttpException) {
      const response = exception.getResponse();

      if (isObject(response)) return response;

      return { statusCode: status, message: response };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    };
  }
}

/**
 * Whether a value is an object rather than a string or a number.
 */
function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}
