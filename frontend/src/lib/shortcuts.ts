import { create } from 'zustand';

/**
 * The keyboard shortcuts.
 *
 * The list lives here rather than in the sheet so that the sheet and the
 * key handler read the same thing: a shortcut that is shown but does not
 * work is worse than one that is not shown, and a shortcut that works but
 * is not shown is a secret.
 *
 * The descriptions say what the key does, not what it is called. "Jump to
 * the search box" is something a reader can act on; "slash" is not.
 */

/** Which part of the app a shortcut belongs to. */
type ShortcutGroup = 'Navigation' | 'Reading' | 'General';

interface Shortcut {
  /** The key as it is pressed, written the way the reader will see it. */
  keys: string;
  /** What the key does. */
  description: string;
  group: ShortcutGroup;
}

/** The groups, in the order the sheet shows them. */
export const SHORTCUT_GROUPS: ShortcutGroup[] = ['Navigation', 'Reading', 'General'];

export const SHORTCUTS: Shortcut[] = [
  { keys: '/', description: 'Jump to the search box', group: 'Navigation' },
  { keys: 'j', description: 'Select the next result', group: 'Navigation' },
  { keys: 'k', description: 'Select the previous result', group: 'Navigation' },
  { keys: 'Enter', description: 'Open the selected result', group: 'Navigation' },
  { keys: 'r', description: 'Turn reading mode on or off, on an article', group: 'Reading' },
  { keys: '?', description: 'Show this sheet', group: 'General' },
  { keys: 'Esc', description: 'Leave a field, close this sheet, or clear the selection', group: 'General' },
];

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
