import { type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '../../lib/cn';
import { axisTicks, largest, niceCeiling } from './chart-scale';

/**
 * A ranked bar chart.
 *
 * The reader's job here is to compare magnitudes and to see the
 * order they come in, so the chart is a row of bars on one baseline,
 * longest first, with the name of the thing in a column beside them.
 * A bar's length is the value; there is one series, so there is one
 * colour and no key.
 *
 * The numbers are on the axis rather than on the end of every bar: ten
 * numbers written beside ten bars is a list the eye reads as a list,
 * not as a ranking, and the axis carries the same figures in a third
 * of the ink. The hover says the exact count, and the table view of
 * the card says all of them.
 */

/**
 * One row of the chart.
 */
export interface RankedBarRow {
  /**
   * What makes the row a row.
   *
   * Two rows may carry the same label: two articles may begin with
   * the same four words, and a name that has been cut short for the
   * column is not a name any more. The key is what tells them
   * apart, so a caller whose labels are not unique says what each
   * row is.
   */
  id?: string;
  /** The name of the thing. */
  label: string;
  /** How big it is. */
  value: number;
  /** Where the name leads, when it leads somewhere. */
  href?: string;
  /** What the hover says about the row. */
  title?: string;
}

/**
 * The width of the column of names.
 *
 * Wide enough for the longest name in the console and no wider: the
 * names are the labels of the rows, and a label column that takes a
 * third of the card is a third of the card the bars do not get.
 *
 * A card whose names are long says so for itself.
 */
const GUTTER = '132px';

/**
 * The gap between the names and the plot.
 */
const GAP = 12;

export function RankedBarChart({
  rows,
  color = 'var(--color-chart-1)',
  formatValue = (value) => String(value),
  emptyText = 'Nothing to show yet.',
  gutter = GUTTER,
}: {
  /** The rows, largest first. */
  rows: RankedBarRow[];
  /** The colour of the bars. */
  color?: string;
  /** How a value is written. */
  formatValue?: (value: number) => string;
  /** What is said when there is nothing to show. */
  emptyText?: string;
  /**
   * The width of the column of names.
   *
   * A card of names that are a word long needs a narrow column, and a
   * card of names that are a sentence long needs a wide one: the
   * names are what the reader is reading, and they are not worth
   * cutting to give the bars more room.
   */
  gutter?: string;
}) {
  if (rows.length === 0) {
    return <p className="py-2 text-2xs text-muted-foreground italic">{emptyText}</p>;
  }

  const top = niceCeiling(largest(rows.map((row) => row.value)));
  const ticks = axisTicks(top);

  const layout = {
    '--gutter': gutter,
    '--gap': `${GAP}px`,
  } as CSSProperties;

  return (
    <div className="flex h-full flex-col" style={layout}>
      <div className="relative flex flex-1 flex-col">
        {/*
          The grid the bars stand on.

          It is behind the bars and a hairline wide, one step off the
          surface: the eye takes it for the edge of the plot rather
          than for a rule, which is what it is for.
        */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0"
          style={{ left: 'calc(var(--gutter) + var(--gap))' }}
        >
          {ticks.map((tick) => (
            <div
              key={tick}
              className="absolute inset-y-0 w-px bg-border"
              style={{ left: `${(tick / top) * 100}%` }}
            />
          ))}
        </div>

        {/*
          The rows.

          They are spread over the height of the plot rather than
          packed against the top of it: the card may be given more
          room than the rows need, and a card with a strip of empty
          space under the last bar is a card that looks broken.
        */}
        <ul className="relative flex flex-1 flex-col justify-between gap-y-2.5">
          {rows.map((row) => {
            const width = top > 0 ? (row.value / top) * 100 : 0;

            return (
              <li
                key={row.id ?? row.label}
                className="grid items-center"
                style={{ gridTemplateColumns: 'var(--gutter) 1fr', columnGap: 'var(--gap)' }}
                title={row.title ?? `${row.label}: ${formatValue(row.value)}`}
              >
                {row.href ? (
                  <Link
                    to={row.href}
                    className="break-words text-right text-xs text-foreground hover:underline"
                    title={row.title ?? row.label}
                  >
                    {row.label}
                  </Link>
                ) : (
                  <span
                    className="break-words text-right text-xs text-foreground"
                    title={row.title ?? row.label}
                  >
                    {row.label}
                  </span>
                )}

                {/*
                  The bar.

                  It is thin, it is square where it leaves the
                  baseline and rounded where it ends, and it is the
                  only coloured thing on the card.

                  The hover is on the row rather than on the bar: a
                  twelve-pixel mark is a small thing to aim at.
                */}
                <div className="h-3">
                  <div
                    data-bar=""
                    className="h-full rounded-r-[4px]"
                    style={{ width: `${width}%`, backgroundColor: color }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/*
        The axis.

        It is under the plot, not beside it: the names have the left
        of the card and the scale has the bottom of it, and the bars
        run from one to the other.
      */}
      <div
        className="mt-1 grid"
        style={{ gridTemplateColumns: 'var(--gutter) 1fr', columnGap: 'var(--gap)' }}
      >
        <span aria-hidden="true" />
        <div className="relative h-4 border-t border-border">
          {ticks.map((tick, index) => (
            <span
              key={tick}
              className={cn(
                'tabular absolute top-1 text-2xs text-muted-foreground',
                index === 0
                  ? 'left-0'
                  : index === ticks.length - 1
                    ? '-translate-x-full'
                    : '-translate-x-1/2',
              )}
              style={{ left: `${(tick / top) * 100}%` }}
            >
              {tick}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
