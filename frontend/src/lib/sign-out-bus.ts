/**
 * Telling the other tabs that the session is over.
 *
 * The cookie is gone as soon as the browser accepts the sign-out, but a
 * tab that is already open still holds an access token, and an access
 * token is valid until it expires. The channel is how that tab hears
 * that the session is over, instead of carrying on for the rest of the
 * token's life.
 *
 * Only the end of a session travels this way. The session itself is in
 * the cookie, which every tab already has.
 */
const CHANNEL_NAME = 'iqz-kb-sign-out';

type SignOutMessage = { type: 'signed-out' };

/**
 * Listen for the sign-out.
 *
 * Returns a function that stops listening.
 */
export function listenForSignOut(handler: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;

  const channel = new BroadcastChannel(CHANNEL_NAME);

  channel.onmessage = (event: MessageEvent<SignOutMessage>) => {
    if (event.data?.type === 'signed-out') handler();
  };

  return () => channel.close();
}

/**
 * Announce that this tab has signed out.
 */
export function announceSignOut(): void {
  if (typeof BroadcastChannel === 'undefined') return;

  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage({ type: 'signed-out' } satisfies SignOutMessage);
  channel.close();
}
