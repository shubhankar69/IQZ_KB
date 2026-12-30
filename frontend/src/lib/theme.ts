import { useCallback, useEffect, useState } from 'react';

const THEME_KEY = 'iqz-kb-theme';

/**
 * The three ways of choosing a theme.
 *
 * `system` is the absence of a choice: the theme follows whatever the
 * operating system says, and follows it as it changes, so a reader who
 * works in a dark room at night and a bright one in the morning gets
 * both without touching anything.
 */
export type Theme = 'light' | 'dark' | 'system';

/** What is on screen right now: the preference, once `system` is resolved. */
type ResolvedTheme = 'light' | 'dark';

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark' || value === 'system';
}

function initialTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (isTheme(stored)) return stored;
  } catch {
    // Storage can be unavailable in private mode; fall through to the
    // system preference.
  }

  return 'system';
}

function prefersDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

/**
 * Light and dark mode.
 *
 * The `.dark` class on `<html>` swaps the CSS custom properties; every
 * Tailwind colour utility follows automatically.
 */
export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(initialTheme);
  const [systemDark, setSystemDark] = useState(prefersDark);

  /**
   * The system preference is followed while it is being used.
   *
   * The reader's operating system changes its mind about dark mode when
   * the sun goes down, and a reader who asked for the system's theme
   * wants that to be followed without reloading the page.
   */
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) return;

    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const resolved: ResolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolved === 'dark');

    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Not fatal: the theme just will not persist across reloads.
    }
  }, [theme, resolved]);

  const setTheme = useCallback((next: Theme) => setThemeState(next), []);

  return { theme, resolved, setTheme };
}
