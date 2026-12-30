import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/**
 * The context a request runs in.
 *
 * The request id is the one thing that ties the pieces of a request
 * together: the log line that says it arrived, the log line that says a
 * user was refused, the row in the audit log that says what an
 * administrator did, and the line an operator reads an hour later.
 *
 * It is carried in an `AsyncLocalStorage` rather than passed down as an
 * argument because the code that needs it is the code that is called
 * from somewhere else: a service deep in a call stack has no business
 * carrying a request id through every signature between it and the
 * request that started it.
 */
interface RequestContext {
  /** The id of the request. Unique, and safe to put in a log. */
  requestId: string;
  /** When the request arrived, in milliseconds since the epoch. */
  startedAt: number;
}

const storage = new AsyncLocalStorage<RequestContext>();

/**
 * Run something inside a request context.
 *
 * Everything the function calls, including everything it calls later and
 * from somewhere else, sees the context.
 */
export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

/**
 * The id of the request being handled, if there is one.
 */
export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

/**
 * A new request id.
 */
export function newRequestId(): string {
  return randomUUID();
}

/**
 * The id of a request, taken from the header when the caller sent one.
 *
 * A caller may send `x-request-id` so that a request can be traced
 * across a chain of services. It is taken only if it looks like an id:
 * a header that carries anything else is a header that would be able to
 * forge a log line, which is the one thing a correlation id must not be
 * able to do.
 */
export function requestIdFromHeader(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return undefined;

  const trimmed = value.trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(trimmed)) return undefined;

  return trimmed;
}
