import { create } from 'zustand';

/**
 * A request to focus the search box.
 *
 * The `/` key is handled outside the page, on the document, so it cannot
 * call `focus()` on an input it does not own. It asks for the focus
 * here instead, and the search page watches for the request.
 *
 * The request is a counter rather than a flag so that asking twice
 * focuses twice. A reader who presses `/` while the box already has the
 * focus expects the second press to select what is in it, and a flag
 * that was already set would not be a request at all.
 */
interface SearchFocusState {
  /** How many times the search box has been asked for. */
  requests: number;
  request: () => void;
}

export const useSearchFocus = create<SearchFocusState>()((set) => ({
  requests: 0,
  request: () => set((state) => ({ requests: state.requests + 1 })),
}));
