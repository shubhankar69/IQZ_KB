import { describe, expect, it } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ChartFrame, seriesColor, type ChartSeries } from './ChartFrame';
import { LineChart } from './LineChart';
import { BarChart } from './BarChart';
import { RankedBarChart } from './RankedBarChart';
import { StatTile } from './StatTile';
import { axisTicks, niceCeiling, position } from './chart-scale';

/**
 * The charts.
 *
 * A chart is a picture of numbers, and the numbers have to be the
 * numbers. Three things have to hold: the scale puts a value where it
 * belongs, every series is named, and the table holds the same numbers
 * the picture draws.
 */

/**
 * The series of a chart.
 */
const written: ChartSeries[] = [
  { key: 'articlesCreated', label: 'Written', color: seriesColor(0) },
  { key: 'articlesPublished', label: 'Published', color: seriesColor(1) },
];

describe('the scale', () => {
  it('ends at a number a person would write', () => {
    expect(niceCeiling(37)).toBe(40);
    expect(niceCeiling(120)).toBe(125);
    expect(niceCeiling(0)).toBe(1);
  });

  it('marks the axis at even divisions of the top', () => {
    expect(axisTicks(37)).toEqual([0, 10, 20, 30, 40]);
  });

  /**
   * A count is a whole number of things, and an axis marked at two and
   * a half articles is a strange thing to write next to one.
   */
  it('marks a count at whole numbers', () => {
    const ticks = axisTicks(10);

    expect(ticks.every((tick) => Number.isInteger(tick))).toBe(true);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(10);
  });

  it('puts a value where it belongs', () => {
    expect(position(50, 100, 200)).toBe(100);
    expect(position(0, 100, 200)).toBe(0);
    expect(position(100, 100, 200)).toBe(200);
  });

  /**
   * A scale with nothing on it has nothing to place, and dividing by
   * zero would put a number where there is no number.
   */
  it('puts everything at the left when there is nothing to show', () => {
    expect(position(5, 0, 200)).toBe(0);
  });
});

describe('the line chart', () => {
  const points = [
    { label: 'Jan 1', values: [2, 1] },
    { label: 'Jan 2', values: [5, 3] },
    { label: 'Jan 3', values: [4, 2] },
  ];

  it('draws a line for each series', () => {
    const { container } = render(
      <LineChart series={written} points={points} description="Two series." />,
    );

    expect(container.querySelectorAll('path')).toHaveLength(2);
  });

  /**
   * The name of a series is in the legend and at the end of its line,
   * so the identity of a line does not rest on its colour.
   */
  it('names a series at the end of its line', () => {
    const { container } = render(
      <LineChart series={written} points={points} description="Two series." />,
    );

    const labels = Array.from(container.querySelectorAll('text')).map((node) => node.textContent);

    expect(labels).toContain('Written');
    expect(labels).toContain('Published');
  });

  /**
   * Two names on top of each other are worse than one name and a
   * legend, so the second one is left out when there is no room for it.
   */
  it('leaves out a name that has no room', () => {
    const touching = [
      { label: 'Jan 1', values: [2, 2] },
      { label: 'Jan 2', values: [5, 5] },
    ];

    const { container } = render(
      <LineChart series={written} points={touching} description="Two series." />,
    );

    const labels = Array.from(container.querySelectorAll('text')).map((node) => node.textContent);

    expect(labels).toContain('Written');
    expect(labels).not.toContain('Published');
  });

  /**
   * A value with no value is not a value of zero, and a line that
   * crossed the gap would say that nothing happened when the truth is
   * that nothing was recorded.
   */
  it('breaks the line where there is no value', () => {
    const withGap = [
      { label: 'Jan 1', values: [null, null] },
      { label: 'Jan 2', values: [5, 3] },
    ];

    const { container } = render(
      <LineChart series={written} points={withGap} description="Two series." />,
    );

    const path = container.querySelector('path');

    expect(path?.getAttribute('d')).not.toContain('NaN');
    expect(path?.getAttribute('d')?.startsWith('M')).toBe(true);
  });

  it('says what the chart is, for a reader who cannot see it', () => {
    const { container } = render(
      <LineChart series={written} points={points} description="The articles written." />,
    );

    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe(
      'The articles written.',
    );
  });
});

describe('the bar chart', () => {
  it('labels every bar with its value', () => {
    render(
      <BarChart
        rows={[
          { label: 'Worked', value: 60 },
          { label: "Didn't work", value: 8 },
        ]}
      />,
    );

    expect(screen.getByText('60')).toBeTruthy();
    expect(screen.getByText('8')).toBeTruthy();
  });

  it('says so when there is nothing to show', () => {
    render(<BarChart rows={[]} emptyText="No tags yet." />);

    expect(screen.getByText('No tags yet.')).toBeTruthy();
  });

  it('leads a name to its article', () => {
    render(
      <MemoryRouter>
        <BarChart rows={[{ label: 'Connection pool exhausted', value: 92, href: '/articles/x' }]} />
      </MemoryRouter>,
    );

    const link = screen.getByText('Connection pool exhausted');

    expect(link.getAttribute('href')).toBe('/articles/x');
  });

  /**
   * A list of names in a panel that has the whole width of a row is
   * a list of names with a great deal of nothing beside them, so the
   * rows go into two columns.
   */
  it('lays the rows out in two columns when it is asked to', () => {
    const { container } = render(
      <BarChart
        rows={[
          { label: 'Liquibase', value: 5 },
          { label: 'Spring', value: 4 },
        ]}
        columns={2}
      />,
    );

    expect(container.querySelector('ul')?.className).toContain('columns-2');
  });

  it('keeps the rows in one column otherwise', () => {
    const { container } = render(
      <BarChart rows={[{ label: 'Liquibase', value: 5 }]} />,
    );

    expect(container.querySelector('ul')?.className).not.toContain('columns-2');
  });
});

describe('the ranked bars', () => {
  const rows = [
    { label: 'Grace Hopper', value: 10 },
    { label: 'Ada Lovelace', value: 4 },
  ];

  it('names every row', () => {
    render(<RankedBarChart rows={rows} />);

    expect(screen.getByText('Grace Hopper')).toBeTruthy();
    expect(screen.getByText('Ada Lovelace')).toBeTruthy();
  });

  /**
   * The scale is on the axis rather than beside every bar: ten
   * numbers written beside ten bars is a list, and the ranking is
   * what the reader came for.
   */
  it('marks the scale on the axis', () => {
    render(<RankedBarChart rows={rows} />);

    expect(screen.getByText('0')).toBeTruthy();
    expect(screen.getByText('10')).toBeTruthy();
  });

  /**
   * The length of the bar is the value, read off the scale.
   */
  it('draws the bars to the scale', () => {
    const { container } = render(<RankedBarChart rows={rows} />);

    const bars = [...container.querySelectorAll('[data-bar]')] as HTMLElement[];
    const widths = bars.map((bar) => Number.parseFloat(bar.style.width));

    expect(bars).toHaveLength(2);
    expect(widths[0]).toBe(100);
    expect(widths[1]).toBe(40);
  });

  it('leads a name to its article', () => {
    render(
      <MemoryRouter>
        <RankedBarChart rows={[{ label: 'Connection pool exhausted', value: 92, href: '/articles/x' }]} />
      </MemoryRouter>,
    );

    const link = screen.getByText('Connection pool exhausted');

    expect(link.getAttribute('href')).toBe('/articles/x');
  });

  it('says so when nobody published anything in the window', () => {
    render(<RankedBarChart rows={[]} emptyText="Nobody has published an article." />);

    expect(screen.getByText(/Nobody has published an article/)).toBeTruthy();
  });
});

describe('the frame', () => {
  it('names every series in the legend', () => {
    render(
      <ChartFrame title="Articles written" series={written} table={{ columns: ['A'], rows: [] }}>
        <svg />
      </ChartFrame>,
    );

    expect(screen.getByText('Written')).toBeTruthy();
    expect(screen.getByText('Published')).toBeTruthy();
  });

  /**
   * A chart with nothing in it yet looks like a chart about nothing,
   * which is a different fact from a chart whose data has not arrived.
   */
  it('says the data is on its way rather than drawing an empty chart', () => {
    render(
      <ChartFrame title="Articles written" loading>
        <svg />
      </ChartFrame>,
    );

    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  /**
   * The two ways of reading the chart are side by side, so the reader
   * can see that there is a choice and which one is in force.
   */
  it('offers the chart and the table side by side', () => {
    render(
      <ChartFrame
        title="Articles written"
        table={{ columns: ['Bucket', 'Written'], rows: [['Jan 1', 2]] }}
      >
        <svg />
      </ChartFrame>,
    );

    const chart = screen.getByRole('button', { name: 'Chart' });
    const table = screen.getByRole('button', { name: 'Table' });

    expect(chart.getAttribute('aria-pressed')).toBe('true');
    expect(table.getAttribute('aria-pressed')).toBe('false');
  });

  /**
   * The table is the other way of reading the chart, and it has to
   * hold the same numbers.
   */
  it('shows the same numbers as a table', () => {
    render(
      <ChartFrame
        title="Articles written"
        series={written}
        table={{ columns: ['Bucket', 'Written'], rows: [['Jan 1', 2]] }}
      >
        <svg />
      </ChartFrame>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Table' }));

    expect(screen.getAllByText('Jan 1').length).toBeGreaterThan(0);
    expect(screen.getByText('2')).toBeTruthy();
  });

  /**
   * The table is the other way of reading the chart, so a name that
   * leads somewhere in the chart leads somewhere in the table too.
   */
  it('links a name that leads somewhere', () => {
    render(
      <MemoryRouter>
        <ChartFrame
          title="Most read"
          table={{
            columns: ['Article', 'Reads'],
            rows: [[{ text: 'PDF export times out', href: '/articles/pdf-export' }, 482]],
          }}
        >
          <svg />
        </ChartFrame>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Table' }));

    const link = screen.getByRole('link', { name: 'PDF export times out' });

    expect(link.getAttribute('href')).toBe('/articles/pdf-export');
    expect(screen.getByText('482')).toBeTruthy();
  });
});

describe('the tile', () => {
  it('shows the label and the number', () => {
    render(<StatTile label="Never verified" value="41" hint="of the articles" />);

    expect(screen.getByText('Never verified')).toBeTruthy();
    expect(screen.getByText('41')).toBeTruthy();
    expect(screen.getByText('of the articles')).toBeTruthy();
  });
});
