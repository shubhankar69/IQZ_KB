import { describe, expect, it } from 'vitest';
import {
  currentShareTokenHash,
  hashShareToken,
  newShareToken,
  runWithShareToken,
  TOKEN_LENGTH,
} from './share-token';

/**
 * The share link's token.
 *
 * The token is the whole of a link's authority, so what is checked here
 * is that it is unguessable, that the database is given a hash rather
 * than the token, and that a request which does not carry one carries
 * nothing into the queries it makes.
 */

describe('a share token', () => {
  it('is long enough to be unguessable', () => {
    expect(newShareToken()).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(newShareToken()).toHaveLength(TOKEN_LENGTH);
  });

  it('is different every time', () => {
    const tokens = new Set(Array.from({ length: 100 }, () => newShareToken()));

    expect(tokens.size).toBe(100);
  });

  it('hashes to a value that is not the token', () => {
    const token = newShareToken();

    expect(hashShareToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashShareToken(token)).not.toBe(token);
  });

  it('hashes the same token the same way every time', () => {
    const token = newShareToken();

    expect(hashShareToken(token)).toBe(hashShareToken(token));
  });
});

describe('a request carrying a share token', () => {
  it('carries the hash into everything the request calls', async () => {
    const token = newShareToken();

    const seen = await runWithShareToken(token, async () => {
      await Promise.resolve();
      return currentShareTokenHash();
    });

    expect(seen).toBe(hashShareToken(token));
  });

  it('carries nothing when there is no token', () => {
    expect(runWithShareToken(undefined, () => currentShareTokenHash())).toBeNull();
    expect(runWithShareToken('', () => currentShareTokenHash())).toBeNull();
    expect(runWithShareToken('   ', () => currentShareTokenHash())).toBeNull();
  });

  it('ignores a header that is not a token this system made', () => {
    // A header is a thing a caller chooses, so one that is nothing like
    // a token is not hashed and not looked up.
    expect(runWithShareToken('x'.repeat(TOKEN_LENGTH + 1), () => currentShareTokenHash())).toBeNull();
  });

  it('does not leak from one request into the next', async () => {
    const token = newShareToken();

    await runWithShareToken(token, async () => {
      await Promise.resolve();
    });

    expect(currentShareTokenHash()).toBeNull();
  });
});
