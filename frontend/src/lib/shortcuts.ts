import { useEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
import { canContribute, canCurate, type Role } from '../shared';
import { isArticlePath } from './reading-mode';
import { moveResultCursor } from './result-cursor';
import { useSearchFocus } from './search-focus';
import type { Theme } from './theme';

/**
 * The keyboard shortcuts.
 *
 * There is one list, and the sheet and the key handler both read it.
 * That is the whole point of it: a shortcut that is shown but does not
 * work is worse than one that is not shown, and a shortcut that works
 * but is not shown is a secret. Two copies of the list would be two
 * things to keep in step, and they would drift.
 *
 * The descriptions say what the key does, not what it is called. "Jump to
 * the search box" is something a reader can act on; "slash" is not.
 */

/** Which part of the app a shortcut belongs to. */
export type ShortcutGroup = 'Navigation' | 'Reading' | 'Writing' | 'General';

/** The groups, in the order the sheet shows them. */
export const SHORTCUT_GROUPS: ShortcutGroup[] = ['Navigation', 'Reading', 'Writing', 'General'];

/**
 * What the reader is looking at.
 *
 * The scope is what a shortcut is judged against: the page on screen
 * and the role of the reader. It is the smallest thing both the sheet
 * and the handler can be given, and the sheet asks the same question
 * of it that the handler does, so what is shown and what works cannot
 * disagree.
 */
export interface ShortcutScope {
  /** The path on screen. */
  pathname: string;
  /** The role of the reader, or undefined when nobody is signed in. */
  role: Role | undefined;
}

/**
 * What a command has to hand to do its work.
 *
 * The scope is part of it, so a command can always ask where it is
 * before it acts.
 */
export interface ShortcutContext extends ShortcutScope {
  /** Where the reader is sent. */
  navigate: (to: string) => void;
  /** Whether the article is in the reading layout. */
  toggleReading: () => void;
  /** The theme the reader has chosen. */
  theme: Theme;
  /** The theme the reader chooses next. */
  setTheme: (theme: Theme) => void;
}

/**
 * A command.
 *
 * A command is an action rather than a key: it may be answered by more
 * than one key, it may be answered by a key only on some pages, and
 * the sheet says so in words rather than by leaving a row out.
 */
export interface ShortcutCommand {
  /** What the command is called. Two commands cannot share one. */
  id: string;
  /**
   * The keys that call it.
   *
   * A single key is written on its own. Two keys in a row are written
   * with a space between them: "g d" is the `d` after the `g`. A
   * modifier is written with a plus: "Ctrl+s".
   */
  keys: string[];
  /** What the key does, in words a reader can act on. */
  description: string;
  /** Where it belongs in the sheet. */
  group: ShortcutGroup;
  /**
   * Where the command applies, in words.
   *
   * The sheet shows this beside a command that is not available here,
   * so a reader learns that the command exists and where it lives
   * rather than being left to wonder whether they have missed something.
   */
  where?: string;
  /**
   * Whether the command applies right now.
   *
   * A command with no rule applies everywhere.
   */
  when?: (scope: ShortcutScope) => boolean;
  /** What it does. */
  run: (context: ShortcutContext) => void;
}

/**
 * The commands the shell answers wherever the reader is.
 *
 * The ones that need a page's own state are not here: a page adds
 * those to the store below while it is on screen, which is the only
 * way a global handler can reach a button that belongs to a page.
 */
export const SHELL_COMMANDS: ShortcutCommand[] = [
  {
    id: 'search.focus',
    keys: ['/'],
    description: 'Jump to the search box',
    group: 'Navigation',
    run: (context) => {
      /**
       * The search page is only visited if the reader is not on it.
       *
       * Navigating to it again would drop the query from the URL, so a
       * reader who pressed `/` to go back to the box they had searched
       * in would find their results gone.
       */
      if (context.pathname !== '/search') context.navigate('/search');

      useSearchFocus.getState().request();
    },
  },
  {
    id: 'results.next',
    keys: ['j'],
    description: 'Select the next result',
    group: 'Navigation',
    run: () => moveResultCursor(1),
  },
  {
    id: 'results.previous',
    keys: ['k'],
    description: 'Select the previous result',
    group: 'Navigation',
    run: () => moveResultCursor(-1),
  },
  {
    id: 'reading.toggle',
    keys: ['r'],
    description: 'Turn reading mode on or off',
    group: 'Reading',
    where: 'on an article',
    when: (scope) => isArticlePath(scope.pathname),
    run: (context) => context.toggleReading(),
  },
  {
    id: 'sheet.toggle',
    keys: ['?'],
    description: 'Show the shortcut sheet',
    group: 'General',
    run: () => useShortcutSheet.getState().toggle(),
  },
  {
    id: 'theme.cycle',
    keys: ['t'],
    description: 'Change the theme',
    group: 'General',
    run: (context) => context.setTheme(nextTheme(context.theme)),
  },
  ...navigationCommands(),
];

/**
 * The places the reader can go, and the keys that take them there.
 *
 * The keys are two in a row: `g` and then the first letter of the
 * place. A prefix rather than a plain letter, because a plain letter
 * would take a key away from everything else and because the places a
 * reader can be are not the same for every role: a viewer has no
 * drafts and a curator has an admin console.
 */
function navigationCommands(): ShortcutCommand[] {
  return [
    {
      id: 'go.dashboard',
      keys: ['g d'],
      description: 'Go to the dashboard',
      group: 'Navigation',
      run: (context) => context.navigate('/'),
    },
    {
      id: 'go.search',
      keys: ['g s'],
      description: 'Go to the search',
      group: 'Navigation',
      run: (context) => {
        if (context.pathname !== '/search') context.navigate('/search');

        useSearchFocus.getState().request();
      },
    },
    {
      id: 'go.browse',
      keys: ['g b'],
      description: 'Go to the browse tree',
      group: 'Navigation',
      run: (context) => context.navigate('/browse'),
    },
    {
      id: 'go.unmet',
      keys: ['g u'],
      description: 'Go to the unmet demand',
      group: 'Navigation',
      run: (context) => context.navigate('/unmet'),
    },
    {
      id: 'go.drafts',
      keys: ['g r'],
      description: 'Go to your drafts',
      group: 'Navigation',
      where: 'for a contributor',
      when: (scope) => canContribute(scope.role),
      run: (context) => context.navigate('/drafts'),
    },
    {
      id: 'go.write',
      keys: ['g w'],
      description: 'Write an article',
      group: 'Navigation',
      where: 'for a contributor',
      when: (scope) => canContribute(scope.role),
      run: (context) => context.navigate('/new'),
    },
    {
      id: 'go.admin',
      keys: ['g a'],
      description: 'Go to the admin console',
      group: 'Navigation',
      where: 'for a curator',
      when: (scope) => canCurate(scope.role),
      run: (context) => context.navigate('/admin'),
    },
  ];
}

/**
 * The next theme in the cycle.
 *
 * Light, then dark, then the system's own, and round again. The order
 * is the one a reader would guess, and it ends where it began.
 */
function nextTheme(theme: Theme): Theme {
  if (theme === 'light') return 'dark';
  if (theme === 'dark') return 'system';
  return 'light';
}

/**
 * The commands the pages have added.
 *
 * A page owns the actions it cannot hand to anybody else: the editor's
 * save and publish, an article's copy of its own link. The handler
 * lives outside the tree, on the document, so it cannot call them, and
 * the store is how they are offered to it.
 */
interface CommandState {
  /** The commands the pages on screen have added. */
  commands: ShortcutCommand[];
  /** Add commands, replacing any with the same id. */
  register: (commands: ShortcutCommand[]) => void;
  /** Take commands away again. */
  unregister: (ids: string[]) => void;
}

export const useCommands = create<CommandState>()((set) => ({
  commands: [],
  register: (incoming) =>
    set((state) => {
      const ids = new Set(incoming.map((command) => command.id));

      return {
        commands: [...state.commands.filter((command) => !ids.has(command.id)), ...incoming],
      };
    }),
  unregister: (ids) =>
    set((state) => ({
      commands: state.commands.filter((command) => !ids.includes(command.id)),
    })),
}));

/**
 * Offer a command for as long as the page is on screen.
 *
 * The command is registered when the page mounts and taken away when
 * it unmounts, so a command belonging to a page that has gone is not
 * left behind to fire at the next page.
 *
 * What the command does is read through a ref rather than captured, so
 * that a command whose body changes does not have to be registered
 * again: the registration is about the key, and the body is about the
 * moment the key was pressed.
 */
export function useShortcutCommand(command: ShortcutCommand): void {
  const register = useCommands((state) => state.register);
  const unregister = useCommands((state) => state.unregister);

  /**
   * The parts of the command that can change while it is registered.
   */
  const live = useRef({ run: command.run, when: command.when });

  useEffect(() => {
    live.current = { run: command.run, when: command.when };
  }, [command.run, command.when]);

  const registered = useMemo<ShortcutCommand>(
    () => ({
      ...command,
      run: (context) => live.current.run(context),
      when: (scope) => (live.current.when ? live.current.when(scope) : true),
    }),
    // The identity of the command is its key and its name. The rest is
    // read through the ref.
    [command.id, command.keys.join(' '), command.description, command.group, command.where],
  );

  useEffect(() => {
    register([registered]);

    return () => unregister([registered.id]);
  }, [register, unregister, registered]);
}

/**
 * Whether the shortcut sheet is open.
 *
 * The sheet is a store rather than a piece of state in the shell because
 * three things open and close it: the `?` key, the button in the rail,
 * and the Escape key. A flag in one of them would have to be pushed into
 * the other two, and the key handler is the one that cannot hold it:
 * it lives outside the tree, on the document.
 */
interface ShortcutSheetState {
  open: boolean;
  show: () => void;
  hide: () => void;
  toggle: () => void;
}

export const useShortcutSheet = create<ShortcutSheetState>()((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
  toggle: () => set((state) => ({ open: !state.open })),
}));

/**
 * Whether a command applies here.
 *
 * The sheet asks this of every command it shows, and the handler asks
 * it of every command it is about to run. They are the same question,
 * asked the same way, so the sheet cannot promise a command that the
 * handler would refuse.
 */
export function commandApplies(command: ShortcutCommand, scope: ShortcutScope): boolean {
  return command.when ? command.when(scope) : true;
}
