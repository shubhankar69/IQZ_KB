/**
 * The share link's token, for the duration of a page.
 *
 * A reader who opens an article through a share link has the token in the
 * URL. Every request the page makes for that article has to carry it, or
 * the API answers 404: the article, its thread, its files and its history
 * are all read under the reader's own rights, and the token is what
 * admits them.
 *
 * Threading it through every API call and every hook between the page and
 * the request is how one of them ends up forgetting it, so it is held
 * here instead and attached by the HTTP client's request interceptor.
 * The page sets it on mount and clears it on unmount, so a reader who
 * navigates away from the shared article stops sending it.
 *
 * The token is a credential: it is kept out of the query string of every
 * request (where a server log would keep it) and sent as a header.
 */
let current: string | undefined;

export function setShareToken(token: string | undefined): void {
  current = token;
}

export function getShareToken(): string | undefined {
  return current;
}
