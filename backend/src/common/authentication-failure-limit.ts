import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/configuration';

/**
 * The window of refused credentials, counted per address.
 *
 * Every other rate limit is counted per user, because a user is the thing
 * the server can identify and the thing whose requests cost anything.
 * A refused credential is the exception: the token named no user, or
 * named somebody who is not the caller, so there is nothing to count it
 * against.
 *
 * The reason the count exists at all is the work rather than the
 * traffic. A request that carries a token the server cannot accept costs
 * a signature verification before it is answered, and a caller who
 * sends a thousand bad tokens in a minute is asking for a thousand
 * verifications whether or not anybody reads the answers. The count
 * bounds that work.
 *
 * The window is the configured one and the number is the configured one,
 * because the application holds no numbers of its own. The counters are
 * in memory, so the limit holds per process: a shared store is the
 * answer if it ever has to hold across processes, and the same answer
 * the request limits give.
 *
 * The count is per address, which is the one thing about a refused
 * request the caller does not choose. A caller behind one gateway is
 * counted with everybody else behind it, which is the price of bounding
 * the work, and the reason the number is generous rather than tight.
 */
@Injectable()
export class AuthenticationFailureLimit {
  /**
   * How many entries the table holds before it is pruned.
   *
   * The table is pruned when it is full, and only the entries whose
   * window has passed are removed, so a fresh burst cannot be lost: it
   * is only dropped when it is old enough that the window covering it
   * has passed.
   */
  private static readonly MAX_ENTRIES = 5_000;

  private readonly windows = new Map<string, { count: number; startedAt: number }>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /**
   * Whether this address has made too many refused attempts recently.
   *
   * The answer is what the caller is told: a caller that is being
   * refused for sending bad credentials is told that it is being
   * refused for sending bad credentials, and that trying again in a
   * moment is the way through. The window is the configured one.
   */
  exceeded(address: string): { exceeded: boolean; retryAfterSeconds: number } {
    const now = Date.now();
    const window = this.windows.get(address);

    if (!window) {
      return { exceeded: false, retryAfterSeconds: 0 };
    }

    if (now - window.startedAt >= this.windowMs()) {
      this.windows.delete(address);
      return { exceeded: false, retryAfterSeconds: 0 };
    }

    if (window.count < this.limit()) {
      return { exceeded: false, retryAfterSeconds: 0 };
    }

    const elapsed = Math.ceil((window.startedAt + this.windowMs() - now) / 1000);

    return { exceeded: true, retryAfterSeconds: Math.max(elapsed, 1) };
  }

  /**
   * Record a refused credential.
   *
   * The window starts with the first refusal and runs from there, so a
   * caller that keeps failing is refused for the rest of the window
   * rather than being allowed to slip through one failure at a time.
   */
  record(address: string): void {
    const now = Date.now();
    const window = this.windows.get(address);

    if (!window || now - window.startedAt >= this.windowMs()) {
      this.windows.set(address, { count: 1, startedAt: now });
      this.prune(now);
      return;
    }

    window.count += 1;
  }

  /**
   * The number of refusals one address may make in the window.
   */
  private limit(): number {
    return this.config.rateLimits.authenticationFailure;
  }

  /**
   * The length of the window, in milliseconds.
   */
  private windowMs(): number {
    return this.config.rateLimits.windowSeconds * 1000;
  }

  /**
   * Drop the entries whose window has passed.
   *
   * The table is only pruned when it is full, and only the entries that
   * have expired are removed. An entry that is still inside its window
   * is kept even if that means the table is over the size, because the
   * count is what the limit is made of.
   */
  private prune(now: number): void {
    if (this.windows.size < AuthenticationFailureLimit.MAX_ENTRIES) return;

    for (const [address, window] of this.windows) {
      if (now - window.startedAt >= this.windowMs()) {
        this.windows.delete(address);
      }
    }
  }
}
