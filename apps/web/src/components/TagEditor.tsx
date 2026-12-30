import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { slugify, type DetectedTag, type Tag, type TagSource } from '@iqz-kb/shared';
import { cn } from '../lib/cn';
import { tagKindMeta } from '../lib/tags';
import { Button } from './ui/button';

export interface EditorTag {
  slug: string;
  displayName: string;
  kind: string;
  /**
   * How the tag arrived, when it was not typed by hand.
   *
   * A tag the detector proposed and the author accepted is
   * `auto_extracted`, and it stays that way through every later edit: the
   * source is a property of the link, not of the moment it was added.
   */
  source?: TagSource;
}

/** The tallest the list may be, and the least it is allowed to shrink to. */
const MAX_LIST_HEIGHT = 256;
const MIN_LIST_HEIGHT = 88;
/** The gap between the field and the list, whichever way it opens. */
const LIST_GAP = 8;

/**
 * The tag editor.
 *
 * Tags are the taxonomy of the knowledge base, so they are the one field
 * where a wrong choice is expensive: a freeform `hibernate` and a canonical
 * `Hibernate` are two different tags, and only one of them shows up when
 * someone filters by technology.
 *
 * So the editor is a combobox over the existing taxonomy rather than a
 * free-text field. It offers what already exists first, shows the kind of
 * each option, and only creates a new tag when nothing matches.
 */
export function TagEditor({
  selected,
  onAdd,
  onRemove,
  onClearAll,
  suggestions,
  detected,
  onAcceptDetected,
}: {
  selected: EditorTag[];
  onAdd: (slug: string, displayName: string, kind: string) => void;
  onRemove: (slug: string) => void;
  /** Empties the whole selection. */
  onClearAll: () => void;
  suggestions: Tag[];
  detected?: Array<DetectedTag & { nearDuplicateOf?: string }>;
  onAcceptDetected?: (tag: DetectedTag) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [placement, setPlacement] = useState<'below' | 'above'>('below');
  const [maxHeight, setMaxHeight] = useState(256);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selectedSlugs = useMemo(() => new Set(selected.map((t) => t.slug)), [selected]);

  /**
   * The legend.
   *
   * The kind of a tag is carried by its colour, so the word does not have
   * to be repeated on every chip, but the colours have to be learnable
   * somewhere. The legend lists only the kinds actually in play: the ones
   * on the selected tags and the detected suggestions, or, when nothing is
   * selected yet, the ones the taxonomy uses.
   */
  const legend = useMemo(() => {
    const kinds = new Set<string>();
    for (const tag of selected) kinds.add(tag.kind);
    for (const tag of detected ?? []) kinds.add(tag.kind);
    if (kinds.size === 0) {
      for (const tag of suggestions) kinds.add(tag.kind);
    }
    return [...kinds].map((kind) => ({ kind, meta: tagKindMeta(kind) }));
  }, [selected, detected, suggestions]);

  /**
   * Keep the list anchored to the field while it is open. The page scrolls
   * behind an absolutely positioned list, so without this the list drifts
   * away from the input it belongs to.
   */
  useEffect(() => {
    if (!open) return;

    const reposition = () => measure();
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
    // `measure` reads the DOM, not the state, so it does not need to be a
    // dependency, re-running it on every render would fight the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /**
   * What the list offers.
   *
   * The most used tags come first, whether or not anything has been typed.
   * With nothing typed that is the difference between a useful list and
   * the first eight tags alphabetically, and with something typed it
   * puts the tag the knowledge base actually files articles under above
   * the near-misses. A tag nobody has used yet sorts last, by name.
   */
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return suggestions
      .filter((tag) => !selectedSlugs.has(tag.slug))
      .filter(
        (tag) =>
          needle === '' ||
          tag.slug.includes(needle) ||
          tag.displayName.toLowerCase().includes(needle),
      )
      .sort(
        (a, b) =>
          (b.usageCount ?? 0) - (a.usageCount ?? 0) ||
          a.displayName.localeCompare(b.displayName),
      )
      .slice(0, 8);
  }, [suggestions, query, selectedSlugs]);

  /**
   * Whether the typed text is worth creating as a new tag. It is not worth
   * it if it already names a tag that is simply not on the first page of
   * suggestions: that would fork the taxonomy.
   *
   * The slug is computed the way the server computes it, which is what
   * `slugify` in the shared package is for. It used to be lowercased here
   * and nothing more, so the two sides disagreed about every name with a
   * space, a slash, a dot or an underscore in it: the client offered to
   * create a tag that already existed, and the server then refused with
   * "a tag called 'spring-boot' already exists".
   */
  const typed = query.trim();
  const typedSlug = slugify(typed);
  const canCreate =
    typed.length > 0 &&
    !suggestions.some(
      (tag) => tag.slug === typedSlug || tag.displayName.toLowerCase() === typed.toLowerCase(),
    );

  const options = [
    ...matches.map((tag) => ({
      key: tag.slug,
      displayName: tag.displayName,
      slug: tag.slug,
      kind: tag.kind,
      usageCount: tag.usageCount,
    })),
    ...(canCreate
      ? [
          {
            key: '__create__',
            displayName: typed,
            slug: typedSlug,
            kind: 'freeform',
            usageCount: undefined,
          },
        ]
      : []),
  ];

  /**
   * Measure again once the list is on the page.
   *
   * The measurement on focus happens before the list is rendered, so it
   * assumes the tallest list; this corrects it to what is actually there.
   */
  useLayoutEffect(() => {
    if (open) measure();
    // `measure` reads the DOM rather than the state, so it does not need
    // to be a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length]);

  function commit(index: number) {
    const option = options[index];
    if (!option) return;
    onAdd(option.slug, option.displayName, option.kind);
    setQuery('');
    setHighlight(0);
    inputRef.current?.focus();
  }

  /**
   * Decide which way the list opens, and how tall it may be.
   *
   * The field sits near the bottom of a long form, and the form's action
   * bar is sticky at the bottom of the area the page scrolls in, so that
   * bar is a floor the list must not cross. A list that ran under it hid
   * the Save and Publish buttons and stopped flush against the bottom of
   * the window.
   *
   * The list opens downward when all of it fits there. When it does not,
   * and there is more room above the field, it opens upward instead; either
   * way its height is capped to the space actually available.
   */
  function measure() {
    const el = inputRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();

    // The page scrolls inside `<main>`; outside the app shell there is
    // nothing but the window.
    const scroller = el.closest('main')?.getBoundingClientRect();
    const ceiling = scroller?.top ?? 0;
    const actions = el.closest('form')?.querySelector('[data-editor-actions]');
    const floor = Math.min(
      scroller?.bottom ?? window.innerHeight,
      actions?.getBoundingClientRect().top ?? Infinity,
    );

    const below = floor - rect.bottom - LIST_GAP;
    const above = rect.top - ceiling - LIST_GAP;

    /**
     * What the list would like: all of it, up to the cap.
     *
     * It is read from the list itself once it exists, so a list of two
     * options does not flip above the field for want of room it was never
     * going to use.
     */
    const wanted = Math.min(
      MAX_LIST_HEIGHT,
      // A couple of pixels of slack: the list reports its height rounded,
      // and a list that overflows by a fraction shows a scrollbar it does
      // not need.
      (listRef.current?.scrollHeight || MAX_LIST_HEIGHT) + 2,
    );

    if (below < wanted && above > below) {
      setPlacement('above');
      setMaxHeight(Math.max(MIN_LIST_HEIGHT, Math.min(wanted, above)));
    } else {
      setPlacement('below');
      setMaxHeight(Math.max(MIN_LIST_HEIGHT, Math.min(wanted, below)));
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setHighlight((current) => Math.min(current + 1, options.length - 1));
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight((current) => Math.max(current - 1, 0));
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      if (open && options.length > 0) commit(highlight);
      else if (canCreate) commit(options.length - 1);
      return;
    }

    if (event.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div>
      {/* The selected tags. */}
      {selected.length > 0 ? (
        <>
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="text-2xs text-muted-foreground">
              {selected.length} tag{selected.length === 1 ? '' : 's'} selected
            </span>
            <button
              type="button"
              onClick={onClearAll}
              className="text-2xs font-medium text-primary transition-colors duration-100 hover:underline"
            >
              Clear all
            </button>
          </div>

          <ul className="mb-3 flex flex-wrap gap-1.5">
            {selected.map((tag) => {
              const meta = tagKindMeta(tag.kind);
              return (
                <li
                  key={tag.slug}
                  title={`${meta.label} · ${tag.displayName}`}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-chip border py-0.5 pr-1 pl-1.5',
                    meta.className,
                  )}
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-70" />
                  <span className="text-xs font-medium">{tag.displayName}</span>
                  <button
                    type="button"
                    onClick={() => onRemove(tag.slug)}
                    aria-label={`Remove ${tag.displayName}`}
                    className="ml-0.5 rounded-[2px] p-0.5 opacity-60 transition-opacity hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="mb-3 text-2xs text-muted-foreground italic">
          No tags yet. Tags are how articles are filtered, so they are worth getting right.
        </p>
      )}

      {/* The combobox. */}
      <div className="relative">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                measure();
                setOpen(true);
                setHighlight(0);
              }}
              onFocus={() => {
                measure();
                setOpen(true);
              }}
              onBlur={() => window.setTimeout(() => setOpen(false), 120)}
              onKeyDown={handleKeyDown}
              placeholder="Search the taxonomy, or type a new tag…"
              aria-label="Add a tag"
              autoComplete="off"
              role="combobox"
              aria-expanded={open}
              aria-controls="tag-suggestions"
              /**
               * Which option is highlighted.
               *
               * The highlight used to live only in the component's own
               * state, so it was painted but never announced: a screen
               * reader heard the list and nothing about which of its
               * options the arrow keys were on. The active descendant
               * is what says so.
               */
              aria-activedescendant={
                open && options.length > 0 ? `tag-option-${options[highlight]?.key}` : undefined
              }
              className="w-full rounded-control border border-input bg-card px-2.5 py-1.5 text-[0.8125rem] text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
            />

            {open && options.length > 0 && (
              <ul
                id="tag-suggestions"
                ref={listRef}
                role="listbox"
                style={{ maxHeight }}
                className={cn(
                  'absolute right-0 left-0 z-30 overflow-y-auto rounded-card border border-border bg-popover py-1 shadow-lg',
                  placement === 'above' ? 'bottom-full mb-1' : 'top-full mt-1',
                )}
              >
                {options.map((option, index) => {
                  const meta = tagKindMeta(option.kind);
                  const isCreate = option.key === '__create__';
                  return (
                    <li
                      key={option.key}
                      id={`tag-option-${option.key}`}
                      role="option"
                      aria-selected={index === highlight}
                      /**
                       * The option is not a focusable control of its own.
                       *
                       * The keyboard is on the input: the arrow keys move
                       * the highlight and Enter takes it. A button inside
                       * the option was a second tab stop, so Tab left the
                       * combobox, landed on one option, and the arrow
                       * keys stopped working because their handler was
                       * bound to the input.
                       */
                      onMouseEnter={() => setHighlight(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => commit(index)}
                      className={cn(
                        'flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors duration-75',
                        index === highlight ? 'bg-muted text-foreground' : 'text-muted-foreground',
                      )}
                    >
                        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', meta.dotClassName)} />
                        <span className={cn('min-w-0 flex-1 truncate', isCreate && 'italic')}>
                          {isCreate ? `Create "${option.displayName}"` : option.displayName}
                        </span>
                        <span className="shrink-0 text-2xs opacity-70">{meta.label}</span>
                        {option.usageCount !== undefined && (
                          <span className="tabular shrink-0 text-2xs opacity-60">
                            {option.usageCount}
                          </span>
                        )}
                        {index === highlight && <Check className="h-3 w-3 shrink-0 opacity-70" />}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <Button
            variant="outline"
            onClick={() => {
              if (canCreate) commit(options.length - 1);
            }}
            disabled={!canCreate}
          >
            Add
          </Button>
        </div>

        {query.trim() === '' && (
          <p className="mt-1.5 text-2xs text-muted-foreground">
            {suggestions.length} tag{suggestions.length === 1 ? '' : 's'} in the taxonomy. Reusing
            one keeps it filterable.
          </p>
        )}
      </div>

      {/* The detector's suggestions, kept separate from the chosen tags. */}
      {detected && detected.length > 0 && (
        <div className="mt-4 rounded-card border border-dashed border-border bg-surface p-3">
          <p className="micro-label mb-2">Suggested from the error signature</p>
          <div className="flex flex-wrap gap-1.5">
            {detected.map((tag) => {
              const meta = tagKindMeta(tag.kind);
              return (
                <button
                  key={`${tag.kind}:${tag.slug}`}
                  type="button"
                  onClick={() => onAcceptDetected?.(tag)}
                  className="inline-flex items-center gap-1.5 rounded-chip border border-border bg-card px-1.5 py-0.5 text-2xs text-muted-foreground transition-colors duration-100 hover:border-primary/50 hover:text-foreground"
                >
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', meta.dotClassName)} />
                  <Plus className="h-3 w-3" />
                  {tag.displayName}
                  <span className="opacity-60">{meta.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* The legend: what each colour means. */}
      {legend.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border pt-3">
          {legend.map(({ kind, meta }) => (
            <span
              key={kind}
              className="inline-flex items-center gap-1.5 text-2xs whitespace-nowrap text-muted-foreground"
            >
              <span
                className={cn('h-1.5 w-1.5 shrink-0 rounded-full opacity-70', meta.dotClassName)}
              />
              {meta.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
