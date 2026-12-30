/**
 * The route a request was made to.
 *
 * One shape for the whole log, so that a record written by a guard and a
 * record written for the request can be read as the same thing.
 *
 * It is the route as it was matched: the template, with the parameters
 * still in place. It is never the path as it arrived, because a path
 * carries whatever the caller typed, and a query string can carry a
 * newline that forges a line.
 *
 * The method is on the record as well, so the route and the method
 * together name the operation: `/api/articles/:id` is a read and a write
 * and a delete, and the method says which.
 */

/**
 * The route of a request that matched nothing.
 *
 * A request that reached no route is still a request, and it is still
 * worth a record.
 */
export const UNMATCHED_ROUTE = 'unmatched';

/**
 * The route of a request, as it was matched.
 */
export function routeOf(request: { route?: { path?: unknown } } | undefined): string {
  const path = request?.route?.path;

  if (typeof path !== 'string' || path.length === 0) {
    return UNMATCHED_ROUTE;
  }

  return path;
}
