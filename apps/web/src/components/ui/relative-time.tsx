import type { ReactNode } from 'react';
import { formatDateTime, formatRelative } from '../../lib/format';

/**
 * A relative date, with the timestamp itself on hover.
 *
 * "5d ago" is what a reader wants at a glance. "Nov 23, 2026 at 14:32" is
 * what they want when they are working out whether an article is still
 * current, or when something happened in relation to a deploy. The
 * tooltip carries the second, so the first can stay short.
 *
 * The tooltip is the native one (a `title` attribute), because it works
 * without JavaScript, on every element, and never gets in the way of the
 * text it describes.
 */
export function RelativeTime({
  value,
  prefix,
  className,
}: {
  /** The timestamp. */
  value: string | null | undefined;
  /** What comes before it: "updated", "last". */
  prefix?: ReactNode;
  className?: string;
}) {
  return (
    <span className={className} title={formatDateTime(value)}>
      {prefix}
      {formatRelative(value)}
    </span>
  );
}
