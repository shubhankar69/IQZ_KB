import { create } from 'zustand';

/**
 * The result cursor.
 *
 * The keyboard moves a cursor through the results on the page: `j` goes
 * down, `k` goes up, and the row under the cursor is the one Enter opens.
 *
 * The cursor is held as the id of the selected article rather than as an
 * index, because the rows come and go. A search replaces the list, a
 * browse page fetches more of it as the reader scrolls, and an index
 * would be pointing at a different article by the time it was used. The
 * id names the article itself, so the cursor stays on it however the
 * list is rebuilt.
 */
interface ResultCursorState {
  /** The id of the selected article, or null when nothing is selected. */
  selectedId: string | null;
  select: (id: string | null) => void;
}

export const useResultCursor = create<ResultCursorState>()((set) => ({
  selectedId: null,
  select: (id) => set({ selectedId: id }),
}));

/**
 * The result rows on the page, in the order they are on the page.
 *
 * They are read from the document rather than kept in a list, so the
 * cursor always walks the rows a reader can actually see. A windowed
 * list holds only a window of its rows in the document, and a cursor
 * that walked a list of every row would walk rows that are not there.
 */
function resultRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-kb-result]'));
}

/**
 * Select a row.
 *
 * The row is marked and the focus is put on its title, so that Enter
 * opens the selected result without the handler having to open it: the
 * browser does that for a focused link.
 *
 * The mark is set on the element as well as in the store, so the row
 * lights up on the same frame the key was pressed rather than on the
 * next one. The store is what makes it last: React writes the mark back
 * on the next render, and takes it off again when the cursor moves on.
 */
export function selectResult(row: HTMLElement | null): void {
  for (const other of document.querySelectorAll('[data-kb-selected="true"]')) {
    other.removeAttribute('data-kb-selected');
  }

  useResultCursor.getState().select(row?.dataset.kbResult ?? null);

  if (!row) return;

  row.setAttribute('data-kb-selected', 'true');

  /**
   * The row is brought into view.
   *
   * The focus below does this too, but only for the title, and only in a
   * browser that scrolls to the focus. Where there is no scrollIntoView
   * to call, the cursor still moves.
   */
  if (typeof row.scrollIntoView === 'function') {
    row.scrollIntoView({ block: 'nearest' });
  }

  row.querySelector<HTMLElement>('[data-kb-result-link]')?.focus();
}

/**
 * Move the cursor through the results.
 *
 * The cursor stops at the ends rather than wrapping round. A list that
 * wraps is a list where holding `j` never ends, and a reader who has
 * reached the last result should be able to tell that they have.
 */
export function moveResultCursor(delta: number): void {
  const rows = resultRows();
  if (rows.length === 0) return;

  const selectedId = useResultCursor.getState().selectedId;
  const current = rows.findIndex((row) => row.dataset.kbResult === selectedId);

  let next: number;

  if (current === -1) {
    // Nothing is selected yet, so the cursor starts at the end it is
    // moving towards.
    next = delta > 0 ? 0 : rows.length - 1;
  } else {
    next = Math.min(Math.max(current + delta, 0), rows.length - 1);
  }

  selectResult(rows[next]);
}

/**
 * Put the cursor down.
 *
 * Nothing is selected afterwards, and the page is left as it was found.
 */
export function clearResultCursor(): void {
  selectResult(null);
}
