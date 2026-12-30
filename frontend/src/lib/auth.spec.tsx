import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useTokenState } from './auth';

/**
 * A JWT with a given expiry. The signature is not checked. The gate only
 * reads the payload.
 */
function tokenExpiringIn(secondsFromNow: number): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');

  const payload = {
    sub: 'user-1',
    exp: Math.floor(Date.now() / 1000) + secondsFromNow,
  };

  return `${encode({ alg: 'none' })}.${encode(payload)}.signature`;
}

describe('useTokenState', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports a token with time left as valid', () => {
    const token = tokenExpiringIn(300);
    const { result } = renderHook(() => useTokenState(token));

    expect(result.current).toBe('valid');
  });

  it('reports an already-expired token as expired', () => {
    const token = tokenExpiringIn(-10);
    const { result } = renderHook(() => useTokenState(token));

    expect(result.current).toBe('expired');
  });

  it('flips to expired when the token runs out while the tab sits idle', () => {
    // This is the bug: the tab is left alone for longer than the token's
    // lifetime. Nothing re-renders on its own, so the expiry has to be
    // observed by a timer. Without it the route gate keeps a spinner on
    // screen and never schedules the refresh that would clear it.
    //
    // The token is created once, outside the hook, because the hook is
    // called on every render and a regenerated token would never expire.
    const token = tokenExpiringIn(300);

    const { result } = renderHook(() => useTokenState(token));

    expect(result.current).toBe('valid');

    act(() => {
      vi.advanceTimersByTime(301_000);
    });

    expect(result.current).toBe('expired');
  });

  it('enters the refresh window before the token expires', () => {
    // The refresh happens a minute early, so the user never sees a stall.
    const token = tokenExpiringIn(300);

    const { result } = renderHook(() => useTokenState(token));

    expect(result.current).toBe('valid');

    act(() => {
      vi.advanceTimersByTime(245_000);
    });

    expect(result.current).toBe('expiring');
  });

  it('reports no token as valid', () => {
    const { result } = renderHook(() => useTokenState(null));

    expect(result.current).toBe('valid');
  });

  it('follows a new token when it changes', () => {
    const { result, rerender } = renderHook(
      ({ token }: { token: string | null }) => useTokenState(token),
      { initialProps: { token: tokenExpiringIn(300) as string | null } },
    );

    expect(result.current).toBe('valid');

    rerender({ token: tokenExpiringIn(-5) });

    expect(result.current).toBe('expired');
  });
});
