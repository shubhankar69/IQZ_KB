import { useState } from 'react';
import { Building2, Shield, Tags as TagsIcon, Users } from 'lucide-react';
import { canCurate, roleAtLeast } from '@iqz-kb/shared';
import { useSession } from '../lib/auth';
import { cn } from '../lib/cn';
import { AuditSection } from './admin/AuditSection';
import { ClientsSection } from './admin/ClientsSection';
import { TaxonomySection } from './admin/TaxonomySection';
import { UsersSection } from './admin/UsersSection';

type Tab = 'clients' | 'taxonomy' | 'users' | 'audit';

const TABS: Array<{ id: Tab; label: string; icon: typeof Building2; adminOnly?: boolean }> = [
  { id: 'clients', label: 'Clients & projects', icon: Building2 },
  { id: 'taxonomy', label: 'Taxonomy', icon: TagsIcon },
  { id: 'users', label: 'Users & access', icon: Users, adminOnly: true },
  { id: 'audit', label: 'Audit log', icon: Shield, adminOnly: true },
];

/**
 * The admin console.
 *
 * Four things live here: the clients and projects articles are attributed
 * to, the tag taxonomy, who can see what, and the audit log. The first two
 * are the curator's job and are open to editors; the last two change who
 * can do what and are administrator-only.
 *
 * This file is the shell only: the header, the tab bar, and the switch
 * between the sections. Each section owns its own state and its own
 * mutations.
 */
export function AdminPage() {
  const { user } = useSession();
  const isAdmin = roleAtLeast(user?.role ?? 'viewer', 'admin');
  const mayCurate = canCurate(user?.role);

  const [tab, setTab] = useState<Tab>('clients');

  if (!mayCurate) {
    return (
      <div className="rounded-card border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
        The admin console is for editors and administrators. Your role is{' '}
        <span className="font-medium text-foreground">{user?.role ?? 'unknown'}</span>.
      </div>
    );
  }

  const visibleTabs = TABS.filter((t) => !t.adminOnly || isAdmin);

  return (
    <div>
      <header className="mb-5">
        <h1 className="mb-1 text-xl font-semibold tracking-tight text-foreground">Admin</h1>
        <p className="text-xs text-muted-foreground">
          Clients, the tag taxonomy, access, and the audit log.
        </p>
      </header>

      {/*
        The tab bar scrolls sideways rather than wrapping. A wrapped tab
        bar puts the active tab on a line of its own, which makes the
        current section harder to see, and it changes height as the
        reader moves between tabs.

        `overflow-y-hidden` is there because the active tab is pulled up
        by a pixel to sit over the rule. Without it, that pixel scrolls
        the bar vertically and draws a scrollbar on a bar that only
        scrolls sideways.
      */}
      <nav className="mb-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors',
              tab === t.id
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <t.icon className="h-3.5 w-3.5" />
            {t.label}
          </button>
        ))}
      </nav>

      {tab === 'clients' && <ClientsSection canCreate={isAdmin} canCurate={mayCurate} />}
      {tab === 'taxonomy' && <TaxonomySection />}
      {tab === 'users' && <UsersSection />}
      {tab === 'audit' && <AuditSection />}
    </div>
  );
}
