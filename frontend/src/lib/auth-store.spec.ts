import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * The auth store holds the access token the API calls use.
 *
 * It is the only credential the SPA has: the refresh token is in an
 * HttpOnly cookie that the browser sends on its own, so there is
 * nothing here for a script in the origin to read (IQZ-012).
 */
beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined') {
    const store = new Map<string, string>();

    globalThis.localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => store.clear(),
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() {
        return store.size;
      },
    } as Storage;
  }
});

/**
 * Everything in localStorage that looks like a token.
 *
 * The store used to be persisted here with the zustand `persist`
 * middleware, which wrote the access, refresh and id tokens into
 * `localStorage['iqz-kb-auth']` (IQZ-012). This is the guard against
 * that coming back.
 */
function tokenShapedValues(): string[] {
  const found: string[] = [];

  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key === null) continue;

    const value = localStorage.getItem(key) ?? '';

    // A JWT, or one of the test tokens.
    if (/eyJ[A-Za-z0-9_-]{5,}/.test(value) || /\b(access|refresh|id)-\d+\b/.test(value)) {
      found.push(`${key}=${value}`);
    }
  }

  return found;
}

const USER = { id: 'u1', email: 'dev@iqz.test', displayName: 'Dev', role: 'developer' as const };

describe('the auth store', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();

    const { useAuthStore } = await import('./auth-store');
    useAuthStore.getState().clear();
  });

  it('takes a session and records when the token expires', async () => {
    const { useAuthStore } = await import('./auth-store');
    const store = useAuthStore.getState();

    store.setSession({ user: USER, accessToken: 'access-1', expiresIn: 300 });

    const state = useAuthStore.getState();
    expect(state.accessToken).toBe('access-1');
    expect(state.user).toEqual(USER);
    expect(state.accessTokenExpiresAt).toBeGreaterThan(Date.now());
  });

  it('replaces the token after a refresh', async () => {
    const { useAuthStore } = await import('./auth-store');
    const store = useAuthStore.getState();

    store.setSession({ user: USER, accessToken: 'access-1', expiresIn: 300 });
    store.setAccessToken({ accessToken: 'access-2', expiresIn: 300 });

    const state = useAuthStore.getState();
    expect(state.accessToken).toBe('access-2');
    // The user is still the same person.
    expect(state.user).toEqual(USER);
  });

  it('clears the session', async () => {
    const { useAuthStore } = await import('./auth-store');
    const store = useAuthStore.getState();

    store.setSession({ user: USER, accessToken: 'access-1', expiresIn: 300 });
    store.clear();

    const state = useAuthStore.getState();
    expect(state.accessToken).toBeNull();
    expect(state.accessTokenExpiresAt).toBeNull();
    expect(state.user).toBeNull();
  });

  it('keeps every token out of localStorage', async () => {
    const { useAuthStore } = await import('./auth-store');
    const store = useAuthStore.getState();

    store.setSession({ user: USER, accessToken: 'access-1', expiresIn: 300 });

    // Nothing is written to storage at all, so there is no token in it.
    expect(localStorage.getItem('iqz-kb-auth')).toBeNull();
    expect(tokenShapedValues()).toEqual([]);

    // And nothing is left behind by the sign-out either.
    store.clear();

    expect(localStorage.getItem('iqz-kb-auth')).toBeNull();
    expect(tokenShapedValues()).toEqual([]);
  });
});
