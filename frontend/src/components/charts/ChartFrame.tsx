import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Table } from 'lucide-react';
import { cn } from '../../lib/cn';
import { Segmented } from '../ui/segmented';

/**
 * The frame every chart sits in.
 *
 * A chart has three parts and the parts are always the same: the
 * title, the legend, and the picture. The legend is there because a
 * colour alone is not an identity: two lines that are close in hue
 * have to be named, and the names have to be the same names in the
 * legend and at the end of each line.
 *
 * The table is the fourth part, and it is not optional. Three of the
 * four series colours sit below three-to-one against white, which is
 * allowed only when the numbers are available another way, and a table
 * is that other way. It is also the answer for a reader who cannot use
 * the picture at all.
 */

/**
 * One series in a chart.
 */
export interface ChartSeries {
  /** The key the data is filed under. */
  key: string;
  /** The name a reader sees. */
  label: string;
  /** The colour of the slot this series takes. */
  color: string;
}

/**
 * One cell of the table.
 *
 * A cell holds a value, and a value may be a link: the name of an
 * article leads to the article, in the chart and in the table alike.
 * The same data read two ways should take the reader to the same place
 * either way.
 */
export type ChartCell = string | number | { text: string; href: string };

/**
 * The table a chart can be read as.
 */
export interface ChartTable {
  columns: string[];
  rows: Array<Array<ChartCell>>;
}

/**
 * The colours of the categorical slots, in order.
 *
 * The order is the safety mechanism and not a preference: the hues are
 * chosen so that neighbouring slots stay apart for a reader who cannot
 * tell them apart by hue, and a chart that needs a fifth series does
 * not make one up.
 */
export const SERIES_COLORS = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)',
] as const;

/**
 * The colour of a slot.
 */
export function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length]!;
}

/**
 * The legend.
 *
 * A legend is drawn for two series and more. One series is named by
 * its own title and does not need a key.
 */
function Legend({ series }: { series: ChartSeries[] }) {
  if (series.length < 2) return null;

  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {series.map((entry) => (
        <li key={entry.key} className="flex items-center gap-1.5 text-2xs text-muted-foreground">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-[2px]"
            style={{ backgroundColor: entry.color }}
          />
          {entry.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * The chart, or the table it can be read as.
 */
export function ChartFrame({
  title,
  description,
  series,
  table,
  actions,
  loading = false,
  className,
  children,
}: {
  title: string;
  description?: string;
  series?: ChartSeries[];
  table?: ChartTable;
  actions?: ReactNode;
  /**
   * Whether the data is still on its way.
   *
   * A chart with nothing in it yet looks like a chart about nothing,
   * which is a different fact from a chart whose data has not arrived.
   */
  loading?: boolean;
  /**
   * Classes for the frame itself.
   *
   * The frame is the panel on the page, so the page decides how wide
   * it is and where it sits. The frame decides what is inside it.
   */
  className?: string;
  children: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);

  return (
    <section
      className={cn(
        'flex flex-col overflow-hidden rounded-card border border-border bg-card',
        className,
      )}
    >
      <div className="flex items-baseline gap-3 border-b border-border bg-surface px-4 py-2.5">
        <h2 className="shrink-0 text-xs font-semibold text-foreground">{title}</h2>
        {description && (
          <p className="min-w-0 flex-1 truncate text-2xs text-muted-foreground" title={description}>
            {description}
          </p>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {actions}
          {table && (
            <Segmented
              label="How to read this"
              value={asTable ? 'table' : 'chart'}
              options={[
                { value: 'chart', label: 'Chart', icon: BarChart },
                { value: 'table', label: 'Table', icon: Table },
              ]}
              onChange={(next) => setAsTable(next === 'table')}
            />
          )}
        </div>
      </div>

      {/*
        The legend is the key to the colours.

        It is only needed where there are colours to key: the table
        has none, and its columns are named in the table itself, so
        the key would be pointing at nothing.
      */}
      {!asTable && series && series.length >= 2 && (
        <div className="border-b border-border px-4 py-2">
          <Legend series={series} />
        </div>
      )}

      {/*
        The body of the frame.

        The chart is the frame's size. The table is drawn over the
        chart's room rather than beside it, so that the two ways of
        reading the same numbers take the same space: the frame does
        not change size when the reader switches, and neither does the
        panel beside it.

        A table that grew to the length of its rows made the frame
        three times as tall, stretched the panel next to it to match,
        and pushed the rest of the dashboard down the page. The table
        scrolls inside the chart's height instead.

        The body grows to fill the frame when the frame is given more
        room than it asked for, which is what happens when the panel
        beside it is in the other reading: the table takes the extra
        rather than the card showing a strip of empty space under it.
      */}
      <div className="relative flex grow flex-col">
        {loading ? (
          <div className="p-4">
            <p className="py-6 text-center text-2xs text-muted-foreground italic">Loading…</p>
          </div>
        ) : (
          <>
            {/*
              The chart stays on the page under the table.

              It is hidden rather than removed, because it is what
              gives the frame its height. It is hidden from a screen
              reader too, or the reader would hear the chart and the
              table of the same numbers one after the other.

              It fills the body as well, so that a chart which can be
              spread over the height it is given does so, rather than
              leaving a strip of empty card under the last mark.
            */}
            <div
              className={cn('flex-1 p-4', asTable && 'invisible')}
              aria-hidden={asTable ? true : undefined}
            >
              {children}
            </div>

            {asTable && table && (
              <div className="absolute inset-0 overflow-y-auto bg-card">
                <table className="w-full text-2xs">
                  <thead>
                    <tr className="border-b border-border">
                      {table.columns.map((column, index) => (
                        <th
                          key={column}
                          scope="col"
                          className={cn(
                            /*
                             * The head of the table stays put while the
                             * body of it is scrolled, so that the
                             * numbers keep their names.
                             *
                             * It is labelled the way the console labels
                             * everything else that is a heading and not
                             * a value, because a column of names and a
                             * column of numbers set the same way are
                             * two things a reader has to read the shape
                             * of to tell apart.
                             */
                            'micro-label sticky top-0 bg-surface px-4 py-2',
                            index === 0 ? 'text-left' : 'text-right',
                          )}
                        >
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row, rowIndex) => (
                      <tr key={rowIndex} className="border-b border-border last:border-b-0">
                        {row.map((cell, cellIndex) => (
                          <td
                            key={cellIndex}
                            className={cn(
                              'px-4 py-1.5 text-foreground',
                              cellIndex === 0 ? 'text-left' : 'tabular text-right',
                            )}
                          >
                            {typeof cell === 'object' ? (
                              <Link to={cell.href} className="text-primary hover:underline">
                                {cell.text}
                              </Link>
                            ) : (
                              cell
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
