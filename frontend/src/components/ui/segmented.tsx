import type { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/cn';

/**
 * A choice between a few options.
 *
 * A segmented control rather than a dropdown, because the choice is
 * between a small number of things and all of them are worth seeing at
 * once: the control says what is on offer and which one is in force.
 *
 * An option may carry an icon instead of a word. The word is still
 * there, for the reader who cannot see the icon and for the tooltip.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  /** The option in force. */
  value: T;
  /** The options on offer. */
  options: Array<{ value: T; label: string; icon?: LucideIcon }>;
  /** What to do when another option is picked. */
  onChange: (value: T) => void;
  /** What the control is choosing between, for a screen reader. */
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex items-center gap-0.5 rounded-control bg-muted p-0.5"
    >
      {options.map((option) => {
        const active = option.value === value;

        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            title={option.label}
            className={cn(
              'rounded-[3px] px-2 py-0.5 text-2xs transition-colors duration-100',
              option.icon && 'px-1.5',
              active
                ? 'bg-card font-medium text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {option.icon ? (
              <>
                <option.icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sr-only">{option.label}</span>
              </>
            ) : (
              option.label
            )}
          </button>
        );
      })}
    </div>
  );
}
