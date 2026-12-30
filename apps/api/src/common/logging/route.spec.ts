import { describe, expect, it } from 'vitest';
import { UNMATCHED_ROUTE, routeOf } from './route';

/**
 * The route of a request.
 *
 * The rule is that one log has one shape: a record written by a guard and
 * a record written for the request have to name the same thing the same
 * way, or a reader has to know which of the two conventions a line
 * follows before they can read it.
 */
describe('the route of a request', () => {
  it('is the route as it was matched, with the parameters still in place', () => {
    expect(routeOf({ route: { path: '/api/articles/:id' } })).toBe('/api/articles/:id');
  });

  it('is unmatched when the request reached no route', () => {
    expect(routeOf({})).toBe(UNMATCHED_ROUTE);
    expect(routeOf(undefined)).toBe(UNMATCHED_ROUTE);
  });

  it('is unmatched when the route is not a path', () => {
    expect(routeOf({ route: { path: /articles/ } })).toBe(UNMATCHED_ROUTE);
    expect(routeOf({ route: { path: '' } })).toBe(UNMATCHED_ROUTE);
  });

  /**
   * The path as it arrived is not the route: it carries whatever the
   * caller typed, and a query string can carry a newline.
   */
  it('is not the path as it arrived', () => {
    const request = {
      route: { path: '/api/search' },
      url: '/api/search?q=a%0Aforged%3Dtrue',
    } as unknown as { route: { path: string } };

    expect(routeOf(request)).toBe('/api/search');
    expect(routeOf(request)).not.toContain('forged');
  });
});
