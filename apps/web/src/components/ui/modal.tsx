import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';

/**
 * A modal panel.
 *
 * The admin console used to open its forms in the page: a new client grew
 * a strip under the table, an edit form grew under its row. That reads
 * well for one form and badly for a table, because the thing being edited
 * is no longer next to the thing being edited about it, and a long list
 * pushes the form off the screen.
 *
 * A panel draws the form over the console instead. The console stays
 * where it was, so there is nothing to scroll back to afterwards, and the
 * form has the width of a dialog rather than the width of the table.
 *
 * It behaves the way a dialog is expected to behave:
 *
 * - Escape closes it, and so does a click on the backdrop.
 * - The keyboard stays inside it. The page behind is still there and
 *   still readable, so a shortcut that fires while the panel is open
 *   would act on something the reader cannot see.
 * - The focus goes back where it came from when the panel closes.
 */
export function Modal({
  open,
  title,
  description,
  size = 'md',
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  /** A line under the title, saying what the panel is for. */
  description?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  onClose: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  /**
   * Where the focus was before the panel opened, and where it goes back.
   *
   * A reader who opened the form with the pencil on a row should find the
   * cursor still on that pencil, not back at the top of the document.
   */
  useEffect(() => {
    if (!open) return;

    const restore =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    /**
     * The first field that can be typed into.
     *
     * The slug of a client being edited is read-only, so the name is the
     * field somebody wants. When there is nothing to type into, the panel
     * itself takes the focus, so the keyboard has somewhere to go.
     */
    const panel = panelRef.current;
    const editable = panel?.querySelector<HTMLElement>(
      'input:not([readonly]):not([type="hidden"]), select, textarea',
    );
    (editable ?? panel)?.focus();

    return () => {
      restore?.focus();
    };
  }, [open]);

  /**
   * The keyboard belongs to the panel while it is open.
   *
   * The listener is on the panel itself rather than on the document, so
   * it runs before the app's own shortcuts do and can stop them. Escape
   * closes the panel; Tab cycles inside it.
   */
  useEffect(() => {
    if (!open) return;

    const panel = panelRef.current;
    if (!panel) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      // The page behind the panel does not get the keyboard.
      event.stopPropagation();

      if (event.key !== 'Tab') return;

      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );

      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    panel.addEventListener('keydown', onKeyDown);
    return () => panel.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-[10vh]"
      onMouseDown={(event) => {
        // A click that starts on the backdrop closes the panel. A click
        // that starts inside it and ends outside it does not, because
        // that is a drag out of a field, not a dismissal.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          'w-full rounded-card border border-border bg-card shadow-lg focus:outline-none',
          size === 'sm' && 'max-w-md',
          size === 'md' && 'max-w-xl',
          size === 'lg' && 'max-w-2xl',
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-border px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[0.9375rem] font-semibold text-foreground">
              {title}
            </h2>
            {description && (
              <p className="mt-0.5 text-2xs leading-relaxed text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title.toLowerCase()}`}
            className="rounded-control p-1 text-muted-foreground transition-colors duration-100 hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="max-h-[70vh] overflow-y-auto px-4 py-3">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
