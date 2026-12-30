export function formatDate(value: string | null | undefined): string {
  if (!value) return 'None';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'None';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * The date and the time, in the reader's own locale.
 *
 * This is what a tooltip shows: the exact moment, not the day, because
 * "5d ago" hides the hour that matters when something is being worked
 * out against a deploy or an incident.
 */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return 'None';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'None';

  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * How long ago something happened, in words.
 *
 * A timestamp in the future is shown as the date it claims rather than as
 * "just now". Nothing in this system can have happened yet, so a future
 * date is either a clock that disagrees or a row that was written with a
 * date that was never checked, and saying "just now" about it hides the
 * one thing the reader needs to see.
 */
export function formatRelative(value: string | null | undefined): string {
  if (!value) return 'None';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'None';

  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);

  if (seconds < 0) return formatDate(value);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 2_592_000) return `${Math.floor(seconds / 86_400)}d ago`;

  return formatDate(value);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * How old an article is, in days. Used for the staleness hint.
 */
export function daysSince(value: string | null | undefined): number {
  if (!value) return 0;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 0;
  return Math.floor((Date.now() - date.getTime()) / 86_400_000);
}

/**
 * A count with its noun, pluralised correctly.
 *
 * "1 article" and "0 articles" are easy to get wrong by hand, and the
 * wrong version reads as a bug to whoever sees it. The irregular case
 * ("1 search", "2 searches") is passed in, because English does not offer
 * a rule that covers it.
 */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/**
 * Group a list by a key.
 *
 * The accumulate-into-a-map loop was written out four times across the
 * admin console and the browse page. It is one loop, and it is here.
 */
export function groupBy<T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();

  for (const item of items) {
    const key = keyOf(item);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }

  return groups;
}
