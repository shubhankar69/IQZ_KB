import { Link, NavLink, Outlet } from 'react-router-dom';
import { CircleAlert, FileText, Keyboard, LayoutDashboard, Library, LogOut, Menu, Monitor, Moon, PenLine, Search, Settings, Sun, X, type LucideIcon } from 'lucide-react';
import { canContribute, canCurate, type Role } from '../shared';
import { useSession } from '../lib/auth';
import { useAllArticles } from '../lib/queries/use-article';
import { useIsReading } from '../lib/reading-mode';
import { useNavDrawer } from '../lib/nav-drawer';
import { useShortcutSheet } from '../lib/shortcuts';
import { useTheme, type Theme } from '../lib/theme';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { ShortcutsDialog } from './ShortcutsDialog';
import { NoticeToast } from './NoticeToast';
import { Spinner } from './ui/spinner';
import { cn } from '../lib/cn';
import markUrl from '../assets/iqz-mark.svg?url';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** A count shown at the end of the row, when there is something to count. */
  badge?: string;
}

/** One row of the navigation rail. */
function NavListItem({ item, onNavigate }: { item: NavItem; onNavigate: () => void }) {
  return (
    <li>
      <NavLink
        to={item.to}
        end={item.end}
        onClick={onNavigate}
        className={({ isActive }) =>
          cn(
            'flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-[0.8125rem] transition-colors duration-100',
            isActive
              ? 'bg-sidebar-active font-medium text-white'
              : 'text-sidebar-foreground hover:bg-white/5 hover:text-white',
          )
        }
      >
        <item.icon className="h-4 w-4 shrink-0 opacity-80" />
        {item.label}
        {item.badge && (
          <span className="tabular ml-auto rounded-chip bg-white/10 px-1.5 py-0.5 text-2xs font-medium text-sidebar-muted">
            {item.badge}
          </span>
        )}
      </NavLink>
    </li>
  );
}

/**
 * The theme, as three choices.
 *
 * A segmented control rather than a switch, because the choice is
 * between three things and not between two: the control says all three
 * are on offer and which one is in force.
 *
 * The system option is first because it is what most readers want, and
 * because it is the one that keeps following the machine rather than
 * the reader's last decision.
 */
function ThemePicker({
  theme,
  onChange,
}: {
  theme: Theme;
  onChange: (theme: Theme) => void;
}) {
  const options: Array<{ value: Theme; icon: LucideIcon; label: string }> = [
    { value: 'system', icon: Monitor, label: 'Match the system' },
    { value: 'light', icon: Sun, label: 'Light' },
    { value: 'dark', icon: Moon, label: 'Dark' },
  ];

  return (
    <div
      role="group"
      aria-label="Theme"
      className="flex min-w-0 flex-1 items-center gap-0.5 rounded-control bg-black/25 p-0.5"
    >
      {options.map((option) => {
        const active = theme === option.value;

        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            title={option.label}
            aria-label={option.label}
            className={cn(
              'flex h-6 flex-1 items-center justify-center rounded-[3px] transition-colors duration-100',
              active ? 'bg-white/15 text-white' : 'text-sidebar-muted hover:text-white',
            )}
          >
            <option.icon className="h-3.5 w-3.5" />
          </button>
        );
      })}
    </div>
  );
}

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'Workspace',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
      { to: '/search', label: 'Search', icon: Search, end: true },
      { to: '/browse', label: 'Browse', icon: Library },
      { to: '/unmet', label: 'Unmet demand', icon: CircleAlert },
    ],
  },
];

/**
 * The admin console is for editors and administrators.
 *
 * The navigation is hidden rather than merely disabled: a role that cannot
 * use a section does not need to be told about it on every page.
 */
function adminItems(role: Role | undefined): NavItem[] {
  if (!canCurate(role)) return [];
  return [{ to: '/admin', label: 'Admin', icon: Settings }];
}

/**
 * The things a reader writes.
 *
 * Everything in the contribute group is something the reader writes, so
 * a reader is offered none of it: a viewer's rail is the places they
 * read. The group is not drawn at all for them, because a heading over
 * an empty list says there is something there and there is not.
 */
function contributeItems(role: Role | undefined, draftCount: number): NavItem[] {
  if (!canContribute(role)) return [];

  return [
    { to: '/new', label: 'Write an article', icon: PenLine },
    {
      to: '/drafts',
      label: 'Drafts',
      icon: FileText,
      badge: draftCount > 0 ? String(draftCount) : undefined,
    },
  ];
}

function initials(name?: string): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Layout() {
  const { user, loading, logout } = useSession();
  const { theme, setTheme } = useTheme();
  const reading = useIsReading();
  const showShortcuts = useShortcutSheet((state) => state.show);

  /**
   * The navigation drawer on a narrow screen.
   *
   * It is in a store rather than in a piece of state here because the
   * keyboard has to be able to close it: Escape is handled outside the
   * tree, on the document, and a flag in this component could not be
   * closed from there.
   */
  const navOpen = useNavDrawer((state) => state.open);
  const openNav = useNavDrawer((state) => state.show);
  const closeNav = useNavDrawer((state) => state.hide);

  /**
   * The keyboard belongs to the shell rather than to a page.
   *
   * The same keys mean the same thing wherever the reader is: `/` is
   * the search box in an article as well as on the search page, and `?`
   * is the shortcut sheet in the admin console as well as in a draft.
   *
   * The theme is handed to it because the theme lives here, and a
   * command that changes it needs the choice the reader has already
   * made.
   */
  useKeyboardShortcuts({ theme, setTheme });

  const canWrite = canContribute(user?.role);
  const drafts = useAllArticles(['draft'], canWrite);
  const draftCount = drafts.data?.length ?? 0;

  /**
   * The groups in the rail, for this role.
   *
   * The workspace is what everybody reads. The contribute group is what
   * somebody writes, and a reader has nothing to contribute, so the
   * group is not drawn for them at all.
   */
  const contribute = contributeItems(user?.role, draftCount);
  const groups: Array<{ label: string; items: NavItem[] }> = [
    ...NAV_GROUPS,
    ...(contribute.length > 0 ? [{ label: 'Contribute', items: contribute }] : []),
  ];

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Spinner />
      </div>
    );
  }

  /**
   * Reading mode takes the navigation rail away.
   *
   * The rail is the console: where to go next and what the session is.
   * A reader who has come here with an error wants the article and
   * nothing else, and the article carries its own way out. The rail
   * comes back the moment reading mode is turned off.
   *
   * The rail is hidden rather than not drawn. Drawing a different tree
   * would unmount the page inside it, and a reader who turned reading
   * mode on halfway down an article would lose their place in it.
   */
  return (
    <div
      data-shell
      className={cn(
        /**
         * `relative` is what makes the clip work.
         *
         * The shell is a fixed frame: `h-screen` with `overflow-hidden`,
         * and the panel inside it is the thing that scrolls. But an
         * absolutely positioned descendant is only clipped by an
         * ancestor if that ancestor is its containing block. Without
         * `relative` here, the containing block is the initial
         * containing block, the shell's `overflow-hidden` does not
         * reach it, and it escapes the frame.
         *
         * The one that escaped was Tailwind's `sr-only`, which is
         * `position: absolute`: the screen-reader label inside an
         * icon-only button of a segmented control. It sat at the flow
         * position of the control, well below the fold, and the window
         * grew a scrollbar of its own to reach it. Two scrollbars, one
         * of them moving the whole frame.
         */
        'relative flex bg-background',
        reading ? 'min-h-screen' : 'h-screen overflow-hidden',
      )}
    >
      {/* Navigation rail. Fixed on small screens, static from `lg` up. */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-transform duration-200 lg:static lg:translate-x-0',
          navOpen ? 'translate-x-0' : '-translate-x-full',
          reading && 'hidden',
        )}
      >
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-sidebar-border px-4">
          <Link to="/" className="flex items-center gap-2.5" onClick={closeNav}>
            <img
              src={markUrl}
              alt="IQZ"
              className="h-7 w-7 shrink-0 select-none"
              draggable={false}
              onDragStart={(event) => event.preventDefault()}
            />
            <span className="text-[0.9375rem] leading-none font-semibold tracking-tight text-white">
              IQZ <span className="font-normal text-sidebar-muted">Knowledge Base</span>
            </span>
          </Link>
          <button
            type="button"
            onClick={closeNav}
            className="ml-auto text-sidebar-muted hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {groups.map((group) => (
            <div key={group.label} className="mb-5 last:mb-0">
              <p className="mb-1.5 px-2.5 text-2xs font-semibold tracking-[0.09em] text-sidebar-muted uppercase">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <NavListItem key={item.to} item={item} onNavigate={closeNav} />
                ))}
              </ul>
            </div>
          ))}

          {adminItems(user?.role).length > 0 && (
            <div className="mb-5 last:mb-0">
              <p className="mb-1.5 px-2.5 text-2xs font-semibold tracking-[0.09em] text-sidebar-muted uppercase">
                Administration
              </p>
              <ul className="space-y-0.5">
                {adminItems(user?.role).map((item) => (
                  <NavListItem key={item.to} item={item} onNavigate={closeNav} />
                ))}
              </ul>
            </div>
          )}
          {/*
            The shell controls live in the account card at the foot of
            the rail rather than as rows of their own.

            They used to be a section of the navigation, which made the
            rail read as a list of places to go and then put two things
            that are not places among them. The theme is a setting and
            the shortcut sheet is a key map, and both belong to the
            reader rather than to the knowledge base, so they sit with
            the reader.
          */}
        </nav>

        {/*
          The account card at the foot of the rail: who is signed in, the
          theme, and the way to the shortcut sheet.

          The theme lives here rather than in the list of navigation
          because it is a setting rather than a destination, and because
          it belongs with the person it belongs to: the reader who signed
          in is the one whose screen it changes.
        */}
        <div className="shrink-0 border-t border-sidebar-border p-3">
          <div className="rounded-card border border-sidebar-border bg-white/5 p-2">
            <div className="flex items-center gap-2.5 px-1 py-1">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] bg-white/10 text-2xs font-semibold text-white">
                {initials(user?.displayName)}
              </span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[0.8125rem] font-medium text-white">
                  {user?.displayName}
                </span>
                {/*
                  The email address, not the role.

                  The role is what the console decides things by, and it is
                  said where it is acted on: on the admin pages and beside
                  the buttons that need it. Printed under the name it says
                  the same thing twice, and the email says something the
                  name does not: which of several people with the same
                  name is signed in.
                */}
                <span className="block truncate text-2xs text-sidebar-muted">{user?.email}</span>
              </span>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                aria-label="Sign out"
                className="rounded-control p-1.5 text-sidebar-muted transition-colors duration-100 hover:bg-white/5 hover:text-white"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-2 flex items-center gap-2">
              <ThemePicker theme={theme} onChange={setTheme} />
              <button
                type="button"
                onClick={showShortcuts}
                title="Keyboard shortcuts"
                aria-label="Keyboard shortcuts"
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control px-2 text-2xs text-sidebar-muted transition-colors duration-100 hover:bg-white/5 hover:text-white"
              >
                <Keyboard className="h-3.5 w-3.5" />
                Shortcuts
              </button>
            </div>
          </div>
        </div>
      </aside>

      {!reading && navOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={closeNav}
          aria-hidden="true"
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/*
          In reading mode the page scrolls with the window rather than
          inside a panel, because a reader reads an article top to
          bottom and a nested scrollbar is a second thing to aim at.
        */}
        <main className={cn('flex-1', !reading && 'overflow-y-auto')}>
          <div
            className={cn(
              'mx-auto w-full px-4 py-6 lg:px-8',
              reading ? 'max-w-[46rem]' : 'max-w-[1440px]',
            )}
          >
            {/*
              The navigation rail is a drawer below `lg`, so something has to
              open it. It lives here rather than in a header of its own:
              a bar that holds one button and nothing else is a header
              that should not be there.

              There is no rail to open in reading mode, so there is no
              button to open it.
            */}
            {!reading && (
              <button
                type="button"
                onClick={openNav}
                className="mb-3 rounded-control p-1.5 text-muted-foreground transition-colors duration-100 hover:bg-muted hover:text-foreground lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="h-4 w-4" />
              </button>
            )}

            <Outlet />
          </div>
        </main>
      </div>

      {/*
        The shortcut sheet is drawn over the app rather than inside the
        rail, so it is still there in reading mode, where the rail is
        not.
      */}
      <ShortcutsDialog />
      <NoticeToast />
    </div>
  );
}
