import type { NextFunction, Request, Response } from 'express';
import type { LogSink } from './log-sink';
import { newRequestId, requestIdFromHeader, runWithRequestContext } from './request-context';
import { routeOf } from './route';
import type { AuthenticatedUser } from '../authenticated-user';
import type { MetricsService } from '../metrics/metrics.service';

/**
 * The request, with the two things the log needs that Express does not
 * carry.
 */
export interface RequestWithContext extends Request {
  /** The id of the request. */
  requestId?: string;
  /** The principal, once a guard has resolved it. */
  user?: AuthenticatedUser;
}

/**
 * The middleware that gives a request its context and its record.
 *
 * It does two things, and they are the same thing seen from two sides.
 * The first is the id: a request gets one, it is carried in an
 * `AsyncLocalStorage` so that everything the request calls can find it,
 * and it is put on the request so that the logger can bind it.
 *
 * The second is the record. One line per request, written when the
 * response is finished, so that the line can say what the answer was.
 *
 * It is middleware rather than an interceptor on purpose. An interceptor
 * runs after the guards, and a request that a guard refused never reaches
 * one, so the refusals would be the requests that are not on the record.
 * A middleware runs before everything, so every request is.
 */
export function requestContextMiddleware(logger: LogSink, metrics: MetricsService) {
  return function requestContext(
    request: RequestWithContext,
    response: Response,
    next: NextFunction,
  ): void {
    const requestId =
      request.requestId ?? requestIdFromHeader(request.headers['x-request-id']) ?? newRequestId();

    request.requestId = requestId;

    const startedAt = Date.now();

    /**
     * The record, written when the response is done.
     *
     * The status is read at that moment because the framework sets it
     * after the handler has returned, and a line that says `200` for a
     * request that was refused says nothing at all.
     *
     * The two events are watched rather than one because a client that
     * hangs up produces a `close` and no `finish`, and a request that
     * produced no record at all is worse than one that produced two.
     */
    let recorded = false;

    const record = (outcome: 'completed' | 'aborted') => {
      if (recorded) return;
      recorded = true;

      logger.info({
        event: 'http.request',
        outcome,
        method: request.method,
        /**
         * The route as it was matched, never as it arrived.
         *
         * A template cannot carry anything a caller chose. The path as
         * it arrived can carry a whole query string, and a query string
         * can carry a newline.
         */
        route: routeOf(request),
        status: response.statusCode,
        duration_ms: Date.now() - startedAt,
        actor_id: request.user?.id ?? null,
        source_ip: request.ip ?? null,
      });

      /**
       * The counters.
       *
       * The route is the template and the status is the number, so the
       * counter has a bounded number of names however many requests are
       * made.
       */
      metrics.increment('iqz_http_requests_total', {
        method: request.method,
        route: routeOf(request),
        status: String(response.statusCode),
      });
      metrics.observeDuration('iqz_http_request_duration_ms', Date.now() - startedAt);
    };

    response.on('finish', () => record('completed'));
    response.on('close', () => record('aborted'));

    runWithRequestContext({ requestId, startedAt }, () => next());
  };
}
