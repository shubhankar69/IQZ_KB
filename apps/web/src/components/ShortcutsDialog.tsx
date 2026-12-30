import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { SHORTCUTS, SHORTCUT_GROUPS, useShortcutSheet } from '../lib/shortcuts';

/**
 * The shortcut sheet.
 *
 * A developer who lives in a tool expects to be able to ask what the
 * keys do without leaving the tool, so the answer is a keypress away
 * rather than a page in a manual somewhere else.
 *
 * It is drawn over the app rather than in it: the reader is asking a
 * question about the app, not doing something in it, and the app
 * behind should stay where it was.
 */
export function ShortcutsDialog() {
  const open = useShortcutSheet((state) => state.open);
  const hide = useShortcutSheet((state) => state.hide);

  const panelRef = useRef<HTMLDivElement>(null);

  /**
   * Where the focus was before the sheet opened.
   *
   * The sheet gives the focus back when it closes. A reader who opened
   * it with `?` while the cursor was on a result should find the cursor
   * still on that result, not back at the top of the document.
   */
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();

    return () => {
      restoreRef.current?.focus();
    };
  }, [open]);

  if (!open) return null;

  /**
   * The focus stays inside the sheet.
   *
   * There are two things in it to focus, the panel and the close button,
   * so Tab cycles between them rather than escaping to the page behind,
   * which is still there and still readable.
   */
  function keepFocusInside(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return;

    const panel = panelRef.current;
    if (!panel) return;

    const focusable = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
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
  }

  return createPortal(
    <div
      data-print="hide"
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-[10vh]"
      onClick={hide}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="kb-shortcuts-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={keepFocusInside}
        className="w-full max-w-md rounded-card border border-border bg-card shadow-lg focus:outline-none"
      >
        <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3">
          <h2 id="kb-shortcuts-title" className="text-[0.9375rem] font-semibold text-foreground">
            Keyboard shortcuts
          </h2>
          <button
            type="button"
            onClick={hide}
            aria-label="Close the shortcut sheet"
            className="rounded-control p-1 text-muted-foreground transition-colors duration-100 hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="max-h-[70vh] overflow-y-auto px-4 py-3">
          {SHORTCUT_GROUPS.map((group) => {
            const items = SHORTCUTS.filter((shortcut) => shortcut.group === group);
            if (items.length === 0) return null;

            return (
              <section key={group} className="mb-4 last:mb-0">
                <h3 className="micro-label mb-2">{group}</h3>

                <dl className="space-y-1.5">
                  {items.map((shortcut) => (
                    <div
                      key={shortcut.keys}
                      className="flex items-center justify-between gap-4"
                    >
                      <dt className="text-[0.8125rem] text-foreground">{shortcut.description}</dt>
                      <dd className="shrink-0">
                        <kbd className="rounded-chip border border-border bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
                          {shortcut.keys}
                        </kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}

          <p className="mt-4 border-t border-border pt-3 text-2xs leading-relaxed text-muted-foreground">
            The shortcuts stand down while you are typing in a field. Press Escape to leave it and
            hand the keyboard back to the page.
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
