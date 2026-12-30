import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The session client.
 *
 * The two things worth testing are that a burst of refreshes is one
 * request, and that a refusal is an answer rather than an error. The
 * realm rotates the refresh token, so two refreshes at once would race:
 * one would succeed and the other would be refused for using a token
 * that has already been used.
 */
const { post } = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock('axios', () => ({
  default: {
    create: () => ({ post }),
  },
}));

describe('the session client', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('exchanges the code and the verifier', async () => {
    const { exchangeSession } = await import('./session');

    post.mockResolvedValue({ data: { accessToken: 'access-1', expiresIn: 300 } });

    const session = await exchangeSession('the-code', 'the-verifier');

    expect(post).toHaveBeenCalledWith('', { code: 'the-code', codeVerifier: 'the-verifier' });
    expect(session.accessToken).toBe('access-1');
  });

  it('turns a refused refresh into no session', async () => {
    const { refreshSession } = await import('./session');

    post.mockRejectedValue(new Error('401'));

    expect(await refreshSession()).toBeNull();
  });

  it('coalesces a burst of refreshes into one request', async () => {
    const { refreshSession } = await import('./session');

    let release: (value: unknown) => void = () => undefined;
    post.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    const first = refreshSession();
    const second = refreshSession();
    const third = refreshSession();

    expect(post).toHaveBeenCalledTimes(1);

    release({ data: { accessToken: 'access-1', expiresIn: 300 } });

    expect(await first).toEqual({ accessToken: 'access-1', expiresIn: 300 });
    expect(await second).toEqual({ accessToken: 'access-1', expiresIn: 300 });
    expect(await third).toEqual({ accessToken: 'access-1', expiresIn: 300 });
  });

  it('asks for the URL that ends the SSO session', async () => {
    const { endSession } = await import('./session');

    post.mockResolvedValue({ data: { logoutUrl: 'http://keycloak.test/logout' } });

    expect(await endSession()).toBe('http://keycloak.test/logout');
    expect(post).toHaveBeenCalledWith('/logout');
  });
});
