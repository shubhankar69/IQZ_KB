import type { ReactNode } from 'react';
import { Button } from './ui/button';

/**
 * The confirmation panel for an action that cannot be taken back.
 *
 * Every confirmation reads the same way: say what is about to happen,
 * then put a way out next to the button that does it. The wording
 * differs per action, the shape does not.
 */
export function ConfirmPanel({
  className,
  description,
  confirmLabel,
  pendingLabel,
  pending,
  variant = 'destructive',
  onCancel,
  onConfirm,
}: {
  /** Where the panel sits: the surrounding box differs by context. */
  className?: string;
  /** What is about to happen, in words. */
  description: ReactNode;
  /** The label on the button that does it. */
  confirmLabel: string;
  /** The label on that button while it is working. */
  pendingLabel: string;
  /** Whether the action is in flight. */
  pending: boolean;
  /** How the action is styled: destructive unless it is reversible. */
  variant?: 'destructive' | 'warning';
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className={className}>
      <p className="mb-2 text-2xs leading-relaxed text-muted-foreground">{description}</p>
      <div className="flex gap-1.5">
        <Button variant="outline" size="sm" className="flex-1" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant={variant}
          size="sm"
          className="flex-1"
          disabled={pending}
          onClick={onConfirm}
        >
          {pending ? pendingLabel : confirmLabel}
        </Button>
      </div>
    </div>
  );
}
