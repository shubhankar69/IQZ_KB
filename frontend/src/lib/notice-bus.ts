/**
 * A short message for the reader.
 *
 * A command that does something the reader cannot see has to say that
 * it did it. A key that copies a link and says nothing leaves the
 * reader wondering whether it worked, and a reader who wonders is a
 * reader who presses the key again.
 *
 * The message is published rather than held, because the command that
 * produces it may live anywhere: the editor, an article, a page that
 * has been closed by the time the message is read.
 */
type Listener = (message: string) => void;

const listeners = new Set<Listener>();

/**
 * Say something to the reader.
 */
export function publishNotice(message: string): void {
  for (const listener of listeners) listener(message);
}

/**
 * Listen for the messages.
 *
 * Returns a function that stops listening.
 */
export function listenForNotices(listener: Listener): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}
