/**
 * The page to come back to.
 *
 * The sign-in is a round trip to Keycloak, which is a full page load, so
 * the route does not survive it. The path is kept in `sessionStorage`
 * for the length of that round trip.
 *
 * It is not a credential: it is a path in this origin, and the value is
 * checked before it is used.
 */
const RETURN_TO_KEY = 'iqz-kb-return-to';

/**
 * Remember where the user was.
 */
export function rememberReturnPath(path: string): void {
  if (!path.startsWith('/') || path.startsWith('//')) return;
  sessionStorage.setItem(RETURN_TO_KEY, path);
}

/**
 * The page to return to, and forget it.
 */
export function takeReturnPath(): string {
  const path = sessionStorage.getItem(RETURN_TO_KEY);
  sessionStorage.removeItem(RETURN_TO_KEY);

  return path && path.startsWith('/') && !path.startsWith('//') ? path : '/';
}
