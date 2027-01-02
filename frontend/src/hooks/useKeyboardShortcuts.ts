import { useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useReadingMode } from '../lib/reading-mode';
import { clearResultCursor } from '../lib/result-cursor';
import { useNavDrawer } from '../lib/nav-drawer';
import { useSession } from '../lib/auth';
import {
  commandApplies,
  SHELL_COMMANDS,
  useCommands,
  useShortcutSheet,
  type ShortcutCommand,
  type ShortcutContext,
} from '../lib/shortcuts';
import type { Theme } from '../lib/theme';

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
 * How long a prefix waits for the key that completes it.
 *
 * Long enough for a reader to find the second key, short enough that a
 * reader who pressed `g` and then thought about it does not find the
 * next key swallowed.
 */
const PREFIX_TIMEOUT = 1500;

/**
 * The keys of a command, split into the modifiers and the key itself.
 *
 * "Ctrl+s" is the Ctrl modifier and the `s` key. "g d" is no modifier
 * and a sequence of two keys.
 */
function splitKeys(keys: string): { modifiers: string[]; key: string } {
  const parts = keys.split('+');
  const key = parts.pop() ?? '';

  return { modifiers: parts, key };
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
 *
 * The list of commands is in the shortcuts module, and the sheet reads
 * the same list, so a shortcut that is shown is a shortcut that works.
 */
export function useKeyboardShortcuts(options: {
  /** The theme the reader has chosen. */
  theme: Theme;
  /** The theme the reader chooses next. */
  setTheme: (theme: Theme) => void;
}): void {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { user } = useSession();
  const toggleReading = useReadingMode((state) => state.toggle);
  const registered = useCommands((state) => state.commands);

  const { theme, setTheme } = options;

  /**
   * Every command the reader could use right now.
   *
   * The shell's own, and the ones the pages on screen have added.
   */
  const commands = useMemo<ShortcutCommand[]>(
    () => [...SHELL_COMMANDS, ...registered],
    [registered],
  );

  /**
   * The keys that arm a sequence rather than doing something.
   *
   * They are read off the commands rather than written down, so a
   * command with a sequence in it is answered by the sequence.
   */
  const prefixes = useMemo(() => {
    const found = new Set<string>();

    for (const command of commands) {
      for (const keys of command.keys) {
        const [first, ...rest] = keys.split(' ');

        if (rest.length > 0 && first) found.add(first);
      }
    }

    return found;
  }, [commands]);

  /**
   * The prefix waiting for the key that completes it.
   */
  const pending = useRef<string | null>(null);
  const timer = useRef<number | null>(null);

  /**
   * The scope every command is judged against.
   *
   * The role is part of it, because what a reader may do is a fact
   * about who they are: a viewer has no drafts to go to and a curator
   * has an admin console.
   */
  const scope = useMemo(
    () => ({ pathname, role: user?.role }),
    [pathname, user?.role],
  );

  useEffect(() => {
    /**
     * The prefix is forgotten.
     *
     * Either the sequence was completed or it was not, and either way
     * the next key is a plain key again.
     */
    function forgetPrefix() {
      pending.current = null;

      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    }

    /**
     * The command a key answers.
     *
     * A key with a modifier is answered only by a command that names
     * the same modifier, and a key without one only by a command that
     * names none: the browser's own shortcuts are the reader's, and
     * the app takes them only where it has said it will.
     */
    function findCommand(key: string, modifiers: string[]): ShortcutCommand | undefined {
      return commands.find((command) =>
        command.keys.some((keys) => {
          const parts = splitKeys(keys);

          if (parts.modifiers.length === 0) {
            return modifiers.length === 0 && parts.key === key;
          }

          return (
            parts.modifiers.length === modifiers.length &&
            parts.modifiers.every((modifier, index) => modifier === modifiers[index]) &&
            parts.key === key
          );
        }),
      );
    }

    /**
     * The command a sequence answers.
     */
    function findSequence(sequence: string): ShortcutCommand | undefined {
      return commands.find((command) => command.keys.includes(sequence));
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;

      const key = event.key;

      /**
       * Escape has a ladder of jobs, and it takes them in order.
       *
       * The browser's own answer to Escape is left alone wherever the
       * app is not the one answering: a reader who is in a field the
       * app knows nothing about keeps the browser's behaviour.
       */
      if (key === 'Escape') {
        forgetPrefix();

        if (useShortcutSheet.getState().open) {
          event.preventDefault();
          useShortcutSheet.getState().hide();
          return;
        }

        /**
         * The drawer on a narrow screen.
         *
         * It covers the page, so Escape is the way out of it that
         * needs no aiming.
         */
        if (useNavDrawer.getState().open) {
          event.preventDefault();
          useNavDrawer.getState().hide();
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

      const modifiers: string[] = [];

      if (event.ctrlKey) modifiers.push('Ctrl');
      if (event.metaKey) modifiers.push('Meta');
      if (event.altKey) modifiers.push('Alt');

      /**
       * The context a command is given when it runs.
       */
      const context: ShortcutContext = {
        pathname,
        role: scope.role,
        navigate,
        toggleReading,
        theme,
        setTheme,
      };

      /**
       * A modifier combination is the app's only where the app has a
       * command for it. Everywhere else the browser keeps it.
       *
       * This is asked before the fields are, because a field does not
       * own a modified key: the reader is typing in the editor and the
       * browser's own answer to Ctrl+S, which is to save the page as
       * a file, is not the answer anybody wants there.
       */
      if (modifiers.length > 0) {
        const command = findCommand(key, modifiers);

        if (command && commandApplies(command, scope)) {
          event.preventDefault();
          command.run(context);
        }

        return;
      }

      if (isTyping(event.target)) return;

      /**
       * The second key of a sequence.
       *
       * A key that completes nothing is not swallowed: it is the key
       * it would have been, and the reader who pressed `g` by mistake
       * does not lose the `j` they meant to press.
       */
      if (pending.current) {
        const sequence = `${pending.current} ${key}`;
        const command = findSequence(sequence);

        forgetPrefix();

        if (command) {
          if (commandApplies(command, scope)) {
            event.preventDefault();
            command.run(context);
          }

          return;
        }
      }

      /**
       * The first key of a sequence.
       */
      if (prefixes.has(key)) {
        event.preventDefault();
        pending.current = key;

        if (timer.current !== null) window.clearTimeout(timer.current);

        timer.current = window.setTimeout(forgetPrefix, PREFIX_TIMEOUT);
        return;
      }

      const command = findCommand(key, []);

      if (command && commandApplies(command, scope)) {
        event.preventDefault();
        command.run(context);
      }
    }

    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [commands, navigate, pathname, prefixes, scope, setTheme, theme, toggleReading]);
}
