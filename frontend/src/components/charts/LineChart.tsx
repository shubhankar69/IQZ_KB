import { useState } from 'react';
import type { ChartSeries } from './ChartFrame';
import { axisTicks, largest, niceCeiling, position } from './chart-scale';

/**
 * A line chart.
 *
 * A line is for a change over time, and it is honest about the shape
 * of the data: a point with no value breaks the line rather than
 * dropping to zero, because "nothing was recorded" and "nothing
 * happened" are different facts and a line that joins them up says the
 * second one when the first one is true.
 */

/**
 * One point of a series.
 */
export interface LineChartPoint {
  /** The label of the bucket, under the axis. */
  label: string;
  /**
   * The value of each series, in the order the series are given.
   *
   * `null` is no value: the bucket is outside the window the data
   * covers, and the line is broken there rather than drawn through.
   */
  values: Array<number | null>;
}

const WIDTH = 720;
const PAD_LEFT = 42;
const PAD_RIGHT = 100;
const PAD_TOP = 14;
const PAD_BOTTOM = 26;

/**
 * The name of a series, beside the end of its line.
 *
 * Two labels that sit on top of each other are worse than one label
 * and a legend, so a label is only drawn where there is room for it.
 */
const LABEL_GAP = 13;

export function LineChart({
  series,
  points,
  height = 210,
  formatValue = (value) => String(value),
  description,
}: {
  series: ChartSeries[];
  points: LineChartPoint[];
  height?: number;
  formatValue?: (value: number) => string;
  /** What the chart says, for a reader who cannot see it. */
  description?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);

  const plotWidth = WIDTH - PAD_LEFT - PAD_RIGHT;
  const plotHeight = height - PAD_TOP - PAD_BOTTOM;

  const values = points.flatMap((point) => point.values.filter((value): value is number => value !== null));
  const top = niceCeiling(largest(values));

  const x = (index: number): number =>
    points.length <= 1
      ? PAD_LEFT + plotWidth / 2
      : PAD_LEFT + (index / (points.length - 1)) * plotWidth;

  const y = (value: number): number => PAD_TOP + plotHeight - position(value, top, plotHeight);

  /**
   * The path of one series.
   *
   * A missing value breaks the path: the line starts again on the
   * other side of the gap rather than crossing it.
   */
  const pathFor = (seriesIndex: number): string => {
    const commands: string[] = [];
    let drawing = false;

    points.forEach((point, index) => {
      const value = point.values[seriesIndex];

      if (value === undefined || value === null) {
        drawing = false;
        return;
      }

      commands.push(`${drawing ? 'L' : 'M'} ${x(index).toFixed(2)} ${y(value).toFixed(2)}`);
      drawing = true;
    });

    return commands.join(' ');
  };

  /**
   * Where the name of each series goes, and which names have room.
   *
   * The names are placed from the top down, and a name that would sit
   * on top of one already placed is left out: the legend carries it.
   */
  const endLabels = series
    .map((entry, index) => {
      const last = points.length - 1;

      for (let point = last; point >= 0; point -= 1) {
        const value = points[point]!.values[index];

        if (value !== undefined && value !== null) {
          return { entry, index, value, y: y(value) };
        }
      }

      return undefined;
    })
    .filter((label): label is { entry: ChartSeries; index: number; value: number; y: number } =>
      label !== undefined,
    )
    .sort((a, b) => a.y - b.y);

  const placed: number[] = [];
  const labelled: typeof endLabels = [];

  for (const label of endLabels) {
    if (placed.some((taken) => Math.abs(taken - label.y) < LABEL_GAP)) continue;

    placed.push(label.y);
    labelled.push(label);
  }

  /**
   * How often the axis is marked.
   *
   * Thirty-one days of labels do not fit, so every fifth one is
   * marked and the rest are left to the tooltip.
   */
  const labelStep = Math.max(1, Math.ceil(points.length / 8));

  const onMove = (event: React.MouseEvent<SVGSVGElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();

    if (rect.width === 0) return;

    const at = ((event.clientX - rect.left) / rect.width) * WIDTH;

    if (points.length === 0) return;

    const ratio = (at - PAD_LEFT) / plotWidth;
    const index = Math.round(ratio * (points.length - 1));

    setHover(Math.min(Math.max(index, 0), points.length - 1));
  };

  const hovered = hover === null ? undefined : points[hover];

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${WIDTH} ${height}`}
        className="w-full"
        role="img"
        aria-label={description ?? 'A line chart.'}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <title>{description ?? 'A line chart.'}</title>

        {axisTicks(top).map((tick) => (
          <g key={tick}>
            <line
              x1={PAD_LEFT}
              x2={WIDTH - PAD_RIGHT}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--color-border)"
              strokeWidth={1}
            />
            <text
              x={PAD_LEFT - 8}
              y={y(tick) + 3}
              textAnchor="end"
              className="tabular"
              fill="var(--color-muted-foreground)"
              fontSize={10}
            >
              {tick}
            </text>
          </g>
        ))}

        {points.map((point, index) =>
          index % labelStep === 0 ? (
            <text
              key={point.label + index}
              x={x(index)}
              y={height - 8}
              textAnchor="middle"
              fill="var(--color-muted-foreground)"
              fontSize={10}
            >
              {point.label}
            </text>
          ) : null,
        )}

        {hover !== null && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={PAD_TOP}
            y2={PAD_TOP + plotHeight}
            stroke="var(--color-muted-foreground)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />
        )}

        {series.map((entry, index) => (
          <path
            key={entry.key}
            d={pathFor(index)}
            fill="none"
            stroke={entry.color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}

        {points.length <= 24 &&
          series.map((entry, seriesIndex) =>
            points.map((point, index) => {
              const value = point.values[seriesIndex];

              if (value === undefined || value === null) return null;

              return (
                <circle
                  key={`${entry.key}-${index}`}
                  cx={x(index)}
                  cy={y(value)}
                  r={4}
                  fill={entry.color}
                  stroke="var(--color-card)"
                  strokeWidth={2}
                />
              );
            }),
          )}

        {hover !== null &&
          series.map((entry, seriesIndex) => {
            const value = points[hover]!.values[seriesIndex];

            if (value === undefined || value === null) return null;

            return (
              <circle
                key={`hover-${entry.key}`}
                cx={x(hover)}
                cy={y(value)}
                r={4.5}
                fill={entry.color}
                stroke="var(--color-card)"
                strokeWidth={2}
              />
            );
          })}

        {labelled.map((label) => (
          <g key={label.entry.key}>
            <circle cx={WIDTH - PAD_RIGHT + 8} cy={label.y} r={3} fill={label.entry.color} />
            <text
              x={WIDTH - PAD_RIGHT + 16}
              y={label.y + 3}
              fill="var(--color-foreground)"
              fontSize={11}
            >
              {label.entry.label}
            </text>
          </g>
        ))}
      </svg>

      {hovered && hover !== null && (
        <div
          className="pointer-events-none absolute top-1 z-10 min-w-[9rem] rounded-card border border-border bg-popover px-2.5 py-1.5 text-2xs shadow-md"
          style={{
            left: `${Math.min(Math.max((x(hover) / WIDTH) * 100, 4), 70)}%`,
          }}
        >
          <p className="mb-1 font-medium text-foreground">{hovered.label}</p>
          <ul className="space-y-0.5">
            {series.map((entry, index) => {
              const value = hovered.values[index];

              if (value === undefined || value === null) return null;

              return (
                <li key={entry.key} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-[2px]"
                    style={{ backgroundColor: entry.color }}
                  />
                  <span className="text-muted-foreground">{entry.label}</span>
                  <span className="tabular ml-auto pl-3 text-foreground">
                    {formatValue(value)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
