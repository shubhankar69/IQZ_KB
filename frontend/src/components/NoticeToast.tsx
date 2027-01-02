import { useEffect, useState } from 'react';
import { listenForNotices } from '../lib/notice-bus';

/**
 * The message a command leaves behind.
 *
 * It is a live region, so a reader who cannot see it is told about it
 * all the same. It goes away by itself: a message that waits for a
 * click is a message that interrupts.
 */
export function NoticeToast() {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(
    () =>
      listenForNotices((next) => {
        setMessage(next);
      }),
    [],
  );

  useEffect(() => {
    if (!message) return;

    const timer = window.setTimeout(() => setMessage(null), 2600);

    return () => window.clearTimeout(timer);
  }, [message]);

  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-print="hide"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4"
    >
      <p className="rounded-card border border-border bg-card px-3 py-2 text-xs text-foreground shadow-lg">
        {message}
      </p>
    </div>
  );
}
