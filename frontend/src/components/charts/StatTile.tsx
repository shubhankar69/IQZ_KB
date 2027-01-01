import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/**
 * One number.
 *
 * A figure on its own is not a chart and does not need to be one: a
 * dashboard opens with a row of them, and the shape of a large number
 * with a small label above it says "this is the headline" in a way
 * that no axis ever will.
 *
 * The value wears the proportional figures rather than the tabular
 * ones. Tabular figures are for columns that have to line up
 * vertically, and a row of tiles lines up by its box rather than by
 * its digits.
 */
export function StatTile({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  /** What the number is. */
  label: string;
  /** The number itself, already formatted. */
  value: string;
  /** A line under the number: what it means, or what moved. */
  hint?: ReactNode;
  /**
   * The state of the number.
   *
   * The status colours are reserved for state, and they are never the
   * only thing carrying the meaning: the label says what the number
   * is either way.
   */
  tone?: 'neutral' | 'warning' | 'danger';
}) {
  return (
    <div className="rounded-card border border-border bg-card px-3.5 py-3">
      <p className="micro-label">{label}</p>
      <p
        className={cn(
          'mt-1 text-2xl leading-none font-semibold tracking-tight',
          tone === 'warning' && 'text-warning',
          tone === 'danger' && 'text-destructive',
          tone === 'neutral' && 'text-foreground',
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-1.5 text-2xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
