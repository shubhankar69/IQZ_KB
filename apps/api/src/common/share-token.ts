import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';

/**
 * The share link's token.
 *
 * A share link lets the person who holds it open one `secret` article
 * they could not otherwise read (migration 032). The token is the whole
 * of the link's authority, so it is treated like a credential: it is
 * never stored, never written to a log, and never put in a query string.
 *
 * The database holds its SHA-256 rather than the token, so a read of
 * `article_share_links` hands nobody a working link, and the token
 * itself is returned once, when the link is created.
 */

/** The header the token travels in. */
export const SHARE_TOKEN_HEADER = 'x-share-token';

/**
 * How long a token this system made is.
 *
 * 32 random bytes in base64url, which is 43 characters with no padding.
 * Anything else is not a token this system made, and is ignored rather
 * than hashed: a header is a thing a caller chooses, and hashing a
 * megabyte of it for every request is work the caller chose too.
 */
export const TOKEN_LENGTH = 43;

/** A new token, for a new link. */
export function newShareToken(): string {
  return randomBytes(32).toString('base64url');
}

/** The value the database holds for a token. */
export function hashShareToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

const storage = new AsyncLocalStorage<{ hash: string }>();

/**
 * Run a request inside a share token.
 *
 * The hash is carried in an `AsyncLocalStorage` for the same reason the
 * request id is: the code that needs it is a repository several calls
 * away from the request, and threading a token through every signature
 * between the two is how a path ends up forgetting it. `withUser` reads
 * it and sets it beside `app.user_id`, so every query in the request is
 * scoped by it.
 *
 * A request with no token, or with something that is not a token, runs
 * outside any context: the database then sees no share token at all.
 */
export function runWithShareToken<T>(token: string | undefined, fn: () => T): T {
  const trimmed = token?.trim();
  if (!trimmed || trimmed.length > TOKEN_LENGTH) return fn();

  return storage.run({ hash: hashShareToken(trimmed) }, fn);
}

/** The hash of the share token the request carries, if it carries one. */
export function currentShareTokenHash(): string | null {
  return storage.getStore()?.hash ?? null;
}
