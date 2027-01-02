import { Link } from 'react-router-dom';
import { cn } from '../../lib/cn';
import { largest } from './chart-scale';

/**
 * A bar chart, laid out as rows.
 *
 * Horizontal, because the names are long and a name that has to be
 * turned to be read is a name that is not read.
 *
 * Every bar carries its own value. The value is the label, and it is
 * there for the same reason the table is: the colour of a bar is not
 * what says how big it is.
 */

/**
 * One row of the chart.
 */
export interface BarChartRow {
  /** The name of the thing. */
  label: string;
  /** How big it is. */
  value: number;
  /** Where the name leads, when it leads somewhere. */
  href?: string;
}

export function BarChart({
  rows,
  color = 'var(--color-chart-1)',
  formatValue = (value) => String(value),
  emptyText = 'Nothing to show yet.',
  columns = 1,
}: {
  rows: BarChartRow[];
  color?: string;
  formatValue?: (value: number) => string;
  emptyText?: string;
  /**
   * How many columns the rows are laid out in.
   *
   * A list of names is wide and shallow: the names are read down a
   * column rather than across a page, and a panel given the whole
   * width of a row would otherwise carry one very long bar per row
   * and a great deal of nothing beside it. Two columns put the rows
   * side by side, and the panel reads as a list rather than as a
   * stretched one.
   */
  columns?: 1 | 2;
}) {
  if (rows.length === 0) {
    return <p className="py-2 text-2xs text-muted-foreground italic">{emptyText}</p>;
  }

  const top = largest(rows.map((row) => row.value));

  return (
    <ul
      className={cn(columns === 2 ? 'columns-2 gap-2.5 gap-x-6' : 'space-y-2.5')}
    >
      {rows.map((row) => {
        const width = top > 0 ? Math.max((row.value / top) * 100, 1.5) : 0;

        return (
          <li key={`${row.label}-${row.value}`} className="break-inside-avoid">
            <div className="flex items-baseline justify-between gap-3">
              {row.href ? (
                <Link
                  to={row.href}
                  className="min-w-0 truncate text-xs text-foreground hover:underline"
                  title={row.label}
                >
                  {row.label}
                </Link>
              ) : (
                <span className="min-w-0 truncate text-xs text-foreground" title={row.label}>
                  {row.label}
                </span>
              )}
              <span className="tabular shrink-0 text-2xs text-muted-foreground">
                {formatValue(row.value)}
              </span>
            </div>
            {/*
              The track is the scale the bar is drawn against and the
              fill is the bar. The fill is square at the baseline and
              rounded at the data end, so the end that carries the
              value is the end that is marked.
            */}
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-r-[3px] bg-muted">
              <div
                className="h-full rounded-r-[3px]"
                style={{ width: `${width}%`, backgroundColor: color }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
