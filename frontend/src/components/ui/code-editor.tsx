import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { ClipboardPaste } from 'lucide-react';
import { cn } from '../../lib/cn';

/**
 * The imperative surface a parent can drive: used by the markdown toolbar
 * to wrap the current selection.
 */
export interface CodeEditorHandle {
  /** Insert text at the cursor, replacing the selection. */
  insert: (text: string) => void;
  /** Wrap the selection in `before`/`after`, or insert a placeholder. */
  wrapSelection: (before: string, after: string, placeholder?: string) => void;
  focus: () => void;
}

interface CodeEditorProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'rows'> {
  value: string;
  onChange: (value: string) => void;
  /** Shows the line-number gutter. Requires `wrap="off"` to stay aligned. */
  lineNumbers?: boolean;
  /** Rendered at the left of the bar: a formatting toolbar, for instance. */
  toolbar?: ReactNode;
  /** Rendered at the right of the bar, before the cursor readout. */
  meta?: ReactNode;
  /** Adds a "paste from clipboard" button to the bar. */
  clipboard?: boolean;
  /** Soft-wraps long lines. Line numbers are disabled when it is on. */
  softWrap?: boolean;
  /** Monospace type. Turn it off for prose fields. */
  mono?: boolean;
  rows?: number;
}

/**
 * A textarea for code, stack traces and markdown.
 *
 * A plain textarea is the wrong control for a stack trace: developers paste
 * them, scroll through them, and need to know where they are in the file.
 * This adds a line-number gutter, a cursor readout, tab-to-indent, and a
 * paste-from-clipboard button: the things a code editor has and a
 * textarea does not.
 */
export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(
  function CodeEditor(
    {
      value,
      onChange,
      lineNumbers = true,
      toolbar,
      meta,
      clipboard = false,
      softWrap = false,
      mono = true,
      rows = 8,
      className,
      onKeyDown,
      onScroll,
      onSelect,
      ...props
    },
    ref,
  ) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    const gutterRef = useRef<HTMLDivElement | null>(null);
    const pendingCaret = useRef<number | null>(null);

    const [cursor, setCursor] = useState({ line: 1, column: 1 });
    const [pasteFailed, setPasteFailed] = useState(false);

    const lineCount = Math.max(value.split('\n').length, 1);

    const readCursor = useCallback(() => {
      const el = innerRef.current;
      if (!el) return;
      const upto = value.slice(0, el.selectionStart);
      const lines = upto.split('\n');
      setCursor({ line: lines.length, column: lines[lines.length - 1].length + 1 });
    }, [value]);

    const insert = useCallback(
      (text: string) => {
        const el = innerRef.current;
        const start = el?.selectionStart ?? value.length;
        const end = el?.selectionEnd ?? start;
        onChange(value.slice(0, start) + text + value.slice(end));
        pendingCaret.current = start + text.length;
      },
      [onChange, value],
    );

    const wrapSelection = useCallback(
      (before: string, after: string, placeholder = '') => {
        const el = innerRef.current;
        const start = el?.selectionStart ?? value.length;
        const end = el?.selectionEnd ?? start;
        const selected = value.slice(start, end) || placeholder;
        onChange(value.slice(0, start) + before + selected + after + value.slice(end));
        // Put the caret after the closing marker so the next keystroke
        // lands outside the formatted run.
        pendingCaret.current = start + before.length + selected.length + after.length;
      },
      [onChange, value],
    );

    useImperativeHandle(ref, () => ({
      insert,
      wrapSelection,
      focus: () => innerRef.current?.focus(),
    }));

    // Apply a caret move that was requested before the value changed.
    useLayoutEffect(() => {
      if (pendingCaret.current === null) return;
      const el = innerRef.current;
      if (el) {
        el.selectionStart = pendingCaret.current;
        el.selectionEnd = pendingCaret.current;
      }
      pendingCaret.current = null;
    }, [value]);

    async function pasteFromClipboard() {
      try {
        const text = await navigator.clipboard.readText();
        if (!text) return;
        insert(text);
        setPasteFailed(false);
      } catch {
        // The clipboard read was denied or the browser has no secure
        // context. Say so rather than failing silently.
        setPasteFailed(true);
        window.setTimeout(() => setPasteFailed(false), 4000);
      }
    }

    function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;

      // Tab indents instead of leaving the field. Escape then Tab moves
      // focus out, so the editor is not a keyboard trap.
      if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        insert('  ');
        return;
      }

      if (event.key === 'Escape') {
        event.currentTarget.blur();
      }
    }

    function handleScroll(event: React.UIEvent<HTMLTextAreaElement>) {
      onScroll?.(event);
      // Keep the gutter in step with the text.
      if (gutterRef.current) {
        gutterRef.current.scrollTop = event.currentTarget.scrollTop;
      }
    }

    const showGutter = lineNumbers && !softWrap;

    return (
      <div
        className={cn(
          'overflow-hidden rounded-control border border-input bg-card transition-colors duration-150',
          'focus-within:border-primary focus-within:ring-2 focus-within:ring-ring/20',
          className,
        )}
      >
        <div className="flex items-center gap-1 border-b border-border bg-surface px-1.5 py-1">
          {toolbar}

          {clipboard && (
            <button
              type="button"
              onClick={() => void pasteFromClipboard()}
              title="Paste from the clipboard"
              className="inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-2xs text-muted-foreground transition-colors duration-100 hover:bg-muted hover:text-foreground"
            >
              <ClipboardPaste className="h-3 w-3" />
              Paste
            </button>
          )}

          {pasteFailed && (
            <span className="text-2xs text-destructive">Clipboard unavailable: use Ctrl+V</span>
          )}

          <div className="ml-auto flex items-center gap-2 pr-1 text-2xs tabular text-muted-foreground">
            {meta}
            <span>
              Ln {cursor.line}, Col {cursor.column}
            </span>
            <span className="hidden sm:inline">
              {lineCount} line{lineCount === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        <div className="flex">
          {showGutter && (
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-11 shrink-0 overflow-hidden border-r border-border bg-surface py-2 pr-2 text-right font-mono text-[0.8125rem] leading-6 text-muted-foreground/50 select-none"
            >
              {Array.from({ length: lineCount }, (_, index) => (
                <div key={index}>{index + 1}</div>
              ))}
            </div>
          )}

          <textarea
            ref={innerRef}
            value={value}
            rows={rows}
            wrap={softWrap ? 'soft' : 'off'}
            spellCheck={false}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            onScroll={handleScroll}
            onSelect={(event) => {
              onSelect?.(event);
              readCursor();
            }}
            onClick={readCursor}
            onKeyUp={readCursor}
            className={cn(
              'min-h-24 flex-1 resize-y bg-transparent px-3 py-2 text-[0.8125rem] leading-6 text-foreground',
              mono ? 'font-mono' : 'font-sans',
              'placeholder:text-muted-foreground focus:outline-none disabled:opacity-60',
              !softWrap && 'overflow-x-auto whitespace-pre',
            )}
            {...props}
          />
        </div>
      </div>
    );
  },
);

CodeEditor.displayName = 'CodeEditor';
