import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/cn';

/**
 * The header of a top-level group.
 *
 * The three levels of the browse view have to be told apart at a glance,
 * because a client name and an article title are both short, bold and
 * dark. They are separated by surface instead: the top level gets a
 * tinted bar with an accent rule, the level below gets a neutral bar
 * indented under it, and the items sit on white, indented again.
 */
export function GroupHeader({
  icon: Icon,
  title,
  description,
  count,
  tone = 'primary',
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  count?: string;
  tone?: 'primary' | 'warning';
}) {
  return (
    <header
      className={cn(
        'relative flex items-center gap-2.5 border-b border-border px-4 py-2',
        tone === 'primary' ? 'bg-primary/5' : 'bg-warning/5',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'absolute inset-y-0 left-0 w-0.5',
          tone === 'primary' ? 'bg-primary' : 'bg-warning',
        )}
      />

      <Icon
        className={cn(
          'h-4 w-4 shrink-0',
          tone === 'primary' ? 'text-primary' : 'text-warning',
        )}
      />

      <h2 className="shrink-0 text-[0.9375rem] font-semibold text-foreground">{title}</h2>

      {description && (
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={description}>
          {description}
        </p>
      )}

      {count && (
        <span className="tabular shrink-0 text-2xs text-muted-foreground">{count}</span>
      )}
    </header>
  );
}
