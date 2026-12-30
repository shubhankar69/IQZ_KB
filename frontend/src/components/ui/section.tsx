import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/**
 * The page's structural blocks.
 *
 * A console is made of boxes: a titled section, a card with a header, a
 * label/value row. Those three shapes appeared in half a dozen pages,
 * each written out again, each drifting a little. They live here so a
 * section on the article page and a section on the editor look like the
 * same thing.
 */

/**
 * A titled block in a page's body.
 */
export function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="mb-6">
      <div className="mb-3 flex items-center justify-between gap-3 border-b border-border pb-1.5">
        {/*
          `section-title` is the hook the reading-mode rules in
          `index.css` hang off: in reading mode a section heading is a
          heading in a page of prose, not a label in a console.
        */}
        <h2 className="section-title text-xs font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * A titled panel, with an optional description and a readout.
 */
export function Panel({
  title,
  description,
  meta,
  children,
  className,
}: {
  title: string;
  description?: string;
  /** A short readout on the right of the panel header. */
  meta?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('mb-4 rounded-card border border-border bg-card', className)}>
      {/* No overflow-hidden here: a dropdown inside the panel has to be
          able to escape it. The header rounds its own corners instead. */}
      <div className="flex items-baseline gap-3 rounded-t-card border-b border-border bg-surface px-4 py-2.5">
        <h2 className="shrink-0 text-xs font-semibold text-foreground">{title}</h2>
        {description && (
          <p className="min-w-0 truncate text-2xs text-muted-foreground">{description}</p>
        )}
        {meta && (
          <span className="tabular ml-auto shrink-0 text-2xs whitespace-nowrap text-muted-foreground">
            {meta}
          </span>
        )}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

/**
 * A label/value row in a metadata rail.
 */
export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-3 py-2">
      <dt className="micro-label">{label}</dt>
      <dd className="min-w-0 text-right text-xs text-foreground">{children}</dd>
    </div>
  );
}

/**
 * A bordered surface with a header bar.
 *
 * The console's standard box: a header strip with a small-caps label, and
 * a body. The label can be replaced by an action of the same height.
 */
export function CardShell({
  title,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div className={cn('overflow-hidden rounded-card border border-border bg-card', className)}>
      {title && (
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <h2 className="micro-label">{title}</h2>
          {action}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </div>
  );
}
