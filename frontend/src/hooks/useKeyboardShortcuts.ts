import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isArticlePath, useReadingMode } from '../lib/reading-mode';
import { clearResultCursor, moveResultCursor } from '../lib/result-cursor';
import { useSearchFocus } from '../lib/search-focus';
import { useShortcutSheet } from '../lib/shortcuts';

/**
 * Whether the key was pressed while the reader was typing.
 *
 * A shortcut that fires while somebody is typing an error message into
 * the search box is a shortcut that eats a character of the error
 * message. So the fields own the keyboard while they have the focus,
 * and Escape is the way out of them.
 */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;

  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * The keyboard.
 *
 * One handler on the document, rather than a handler on every part of
 * the app that might want a key. The shortcuts are the same wherever
 * the reader is, and a shortcut that works on one page and not on
 * another is a shortcut the reader has to learn twice.
 *
 * The handler sits outside the tree because the keys are global: `/`
 * from an article has to reach the search page, which is not mounted
 * yet at the moment the key is pressed.
 */
export function useKeyboardShortcuts(): void {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const toggleReading = useReadingMode((state) => state.toggle);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;

      /**
       * The browser's own shortcuts are left alone.
       *
       * Ctrl-K, Ctrl-J and the rest are the reader's, and a web app
       * that takes them is a web app that gets in the way.
       */
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const key = event.key;

      if (key === 'Escape') {
        if (useShortcutSheet.getState().open) {
          event.preventDefault();
          useShortcutSheet.getState().hide();
          return;
        }

        /**
         * Escape leaves the field.
         *
         * The search box takes the focus when the page opens, and
         * pressing `/` gives it back. While it has the focus, `j` and
         * `k` are characters rather than movement, so Escape hands the
         * keyboard back to the page.
         */
        const active = document.activeElement;
        if (active instanceof HTMLElement && isTyping(active)) {
          active.blur();
          return;
        }

        clearResultCursor();
        return;
      }

      // While the sheet is open it is the only thing on the keyboard.
      if (useShortcutSheet.getState().open) {
        if (key === '?') {
          event.preventDefault();
          useShortcutSheet.getState().hide();
        }
        return;
      }

      if (isTyping(event.target)) return;

      switch (key) {
        case '/':
          event.preventDefault();

          /**
           * The search page is only visited if the reader is not on it.
           *
           * Navigating to it again would drop the query from the URL, so
           * a reader who pressed `/` to go back to the box they had
           * searched in would find their results gone.
           */
          if (pathname !== '/search') navigate('/search');

          useSearchFocus.getState().request();
          break;

        case 'j':
          event.preventDefault();
          moveResultCursor(1);
          break;

        case 'k':
          event.preventDefault();
          moveResultCursor(-1);
          break;

        case 'r':
          // Reading mode is a way of reading an article. On any other
          // page there is nothing for it to read, so the key does
          // nothing there rather than setting a preference the reader
          // did not ask for.
          if (!isArticlePath(pathname)) return;
          event.preventDefault();
          toggleReading();
          break;

        case '?':
          event.preventDefault();
          useShortcutSheet.getState().toggle();
          break;
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [navigate, pathname, toggleReading]);
}
