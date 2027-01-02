import { create } from 'zustand';

/**
 * The navigation drawer.
 *
 * It is the rail on a narrow screen, where it covers the page and is
 * closed by a button, a click on the backdrop, or a click on a link in
 * it.
 *
 * It is a store rather than a piece of state in the shell because the
 * keyboard has to be able to close it, and the keyboard handler lives
 * outside the tree: a state in the shell could only be closed by the
 * shell, and the shell is not where Escape is handled.
 */
interface NavDrawerState {
  /** Whether the drawer is open. */
  open: boolean;
  /** Open the drawer. */
  show: () => void;
  /** Close the drawer. */
  hide: () => void;
}

export const useNavDrawer = create<NavDrawerState>()((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));
