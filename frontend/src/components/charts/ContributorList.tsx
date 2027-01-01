import type { DashboardContributor } from '../../shared';
import { largest } from './chart-scale';
import { formatBucketDate } from '../../lib/format';

/**
 * The contributors list.
 *
 * A ranking of the people who published the most in the window, and
 * under each name a strip of one mark per bucket of the window: the
 * reader gets the ranking and the timing together, and the strip
 * answers "when" without a second chart.
 *
 * The strip is a fixed width whatever the number of buckets, so the
 * rows are the same weight whether the window is thirty days or twelve
 * months. The marks narrow as the buckets multiply, and the gap
 * between them narrows with them: a mark a reader cannot see is a
 * bucket they published nothing in, which is the same as saying
 * nothing.
 */

/**
 * The width of a strip, in pixels.
 */
const STRIP_WIDTH = 280;

/**
 * The height of the tallest mark, in pixels.
 */
const TRACK_HEIGHT = 14;

/**
 * The gap between two marks, in pixels.
 */
const GAP = 1;

/**
 * The widest a mark may be.
 *
 * A strip of twelve marks that each fill their slot is a row of
 * blocks; the marks narrow as the window gets finer, so the strip
 * stays a set of marks rather than a set of blocks.
 */
const MAX_WIDTH = 14;

export function ContributorList({
  people,
  buckets,
  bucket,
  emptyText = 'Nobody has published an article in this window.',
}: {
  /** The people, most articles first. */
  people: DashboardContributor[];
  /** The buckets of the window, first to last. */
  buckets: string[];
  /** How wide one bucket is. */
  bucket: 'day' | 'month';
  emptyText?: string;
}) {
  if (people.length === 0) {
    return <p className="py-2 text-2xs text-muted-foreground italic">{emptyText}</p>;
  }

  const count = people[0]!.counts.length;
  const max = largest(people.flatMap((person) => person.counts));
  const width = Math.min(
    MAX_WIDTH,
    Math.max(1, Math.floor(STRIP_WIDTH / Math.max(count, 1)) - GAP),
  );

  const first = buckets[0] ?? '';
  const last = buckets[buckets.length - 1] ?? '';

  return (
    <div>
      {/*
        The ends of the window, over the strips.

        Without them the marks are a row of shapes with no position
        attached to them: this says that the left of a strip is the
        start of the window and the right of it is the end.
      */}
      <div
        className="mb-1 flex items-baseline justify-between text-2xs text-muted-foreground"
        style={{ width: `${STRIP_WIDTH}px`, maxWidth: '100%' }}
      >
        <span>{formatBucketDate(first, bucket)}</span>
        <span>{formatBucketDate(last, bucket)}</span>
      </div>

      <ul className="space-y-2.5">
        {people.map((person) => (
          <li key={person.id}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-xs text-foreground">{person.displayName}</span>
              <span className="tabular shrink-0 text-2xs text-muted-foreground">
                {person.publishedCount}
              </span>
            </div>
            <div className="mt-1 flex items-end" style={{ height: `${TRACK_HEIGHT}px` }}>
              {person.counts.map((value, index) => (
                <span
                  key={index}
                  title={`${formatBucketDate(buckets[index] ?? '', bucket)}: ${value}`}
                  className="rounded-t-[1px] bg-chart-1"
                  style={{
                    width: `${width}px`,
                    height: `${
                      max > 0
                        ? Math.max(Math.round((value / max) * TRACK_HEIGHT), value > 0 ? 1 : 0)
                        : 0
                    }px`,
                    marginRight: `${GAP}px`,
                  }}
                />
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
