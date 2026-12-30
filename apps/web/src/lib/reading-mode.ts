import { useLocation } from 'react-router-dom';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * Reading mode.
 *
 * An article is read, not administered: it is prose, code, and the
 * order symptom → cause → fix. Reading mode is the version of the
 * article set for that, with the console taken off the page.
 *
 * It is kept between articles because a reader who wants it wants it
 * for the next one too, and because a toggle that forgets itself is a
 * toggle that has to be pressed every time.
 *
 * The state is in a store rather than in the article page because the
 * preference belongs to the reader rather than to the article, and
 * because it has to survive the page being replaced by the next one.
 */
interface ReadingModeState {
  /** Whether the reader wants articles in the reading layout. */
  on: boolean;
  toggle: () => void;
}

export const useReadingMode = create<ReadingModeState>()(
  persist(
    (set) => ({
      on: false,
      toggle: () => set((state) => ({ on: !state.on })),
    }),
    {
      name: 'iqz-kb-reading-mode',
      storage: createJSONStorage(() => localStorage),
    },
  ),
);

/**
 * Whether a path is an article being read.
 *
 * The editor is not one: an editor is a form, and a form is not read.
 * The path is asked rather than the route's element type because the
 * article and its editor share a prefix, and only the article is prose.
 */
export function isArticlePath(pathname: string): boolean {
  return /^\/articles\/[^/]+$/.test(pathname);
}

/**
 * Whether this page is being read.
 *
 * Two things have to agree: the reader wants reading mode, and this
 * page is an article rather than something else that happens to be on
 * screen. Both the shell and the article page ask this question, so
 * they ask it here: two places deciding it separately is two places
 * that can decide it differently.
 */
export function useIsReading(): boolean {
  const { pathname } = useLocation();
  const on = useReadingMode((state) => state.on);

  return on && isArticlePath(pathname);
}
