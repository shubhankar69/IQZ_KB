import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronRight, Pencil, Plus, X } from 'lucide-react';
import { ROLES, ROLE_LABELS, canCurate, type AdminUser, type ClientAccessGrant, type ClientSummary } from '../../shared';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { invalidate } from '../../lib/query';
import { queryKeys } from '../../lib/query-keys';
import { groupBy, plural } from '../../lib/format';
import { matchesTerm } from '../../lib/search';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/form';
import { SearchField } from '../../components/ui/search-field';
import { Spinner } from '../../components/ui/spinner';
import { SizedSelect } from '../../components/ui/sized-select';

/**
 * Who can see what.
 *
 * Administrator-only: it changes who is allowed to do things.
 */
export function UsersSection() {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [term, setTerm] = useState('');

  const users = useQuery({
    queryKey: queryKeys.adminUsers(),
    queryFn: () => api.adminUsers(),
  });
  const access = useQuery({
    queryKey: queryKeys.clientAccess(),
    queryFn: () => api.clientAccess(),
  });
  const clients = useQuery({
    queryKey: queryKeys.adminClients(),
    queryFn: () => api.adminClients(),
  });

  const updateUser = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: { role?: string | null; isActive?: boolean; displayName?: string };
    }) => api.updateUser(id, payload),
    onSuccess: () => invalidate(queryClient, [queryKeys.adminUsers()]),
  });

  const grant = useMutation({
    mutationFn: ({ userId, clientId }: { userId: string; clientId: string }) =>
      api.grantClientAccess(userId, clientId),
    onSuccess: () => invalidate(queryClient, [queryKeys.clientAccess()]),
  });

  const revoke = useMutation({
    mutationFn: ({ userId, clientId }: { userId: string; clientId: string }) =>
      api.revokeClientAccess(userId, clientId),
    onSuccess: () => invalidate(queryClient, [queryKeys.clientAccess()]),
  });

  /**
   * A refused change says so.
   *
   * All three mutations used to fail silently: the API refused the
   * change, the row went back to what it had been, and the
   * administrator had no way of knowing that nothing had happened. A
   * role change that was refused looked exactly like a role change that
   * had been applied.
   */
  const failure = updateUser.error ?? grant.error ?? revoke.error;

  if (users.isLoading) return <Spinner className="mx-auto my-12" />;

  const grantsByUser = groupBy(access.data ?? [], (grant: ClientAccessGrant) => grant.userId);

  /**
   * The search.
   *
   * A user is matched on their name and their email address: the two
   * things somebody looking for a colleague knows.
   */
  const allUsers = users.data ?? [];

  const visibleUsers = allUsers.filter((user) =>
    matchesTerm(term, user.displayName, user.email),
  );

  return (
    <section className="overflow-hidden rounded-card border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="micro-label">
            Users
            <span className="tabular ml-2 text-2xs font-normal text-muted-foreground">
              {term
                ? `${visibleUsers.length} of ${allUsers.length}`
                : `${allUsers.length} user${allUsers.length === 1 ? '' : 's'}`}
            </span>
          </h2>
          <p className="mt-1 text-2xs text-muted-foreground">
            Roles normally come from Keycloak. Pinning one here overrides the token until it is
            cleared.
          </p>
        </div>

        <SearchField
          className="w-full shrink-0 sm:w-56"
          value={term}
          onChange={setTerm}
          label="Search the users"
          placeholder="Search by name or email…"
        />
      </div>

      {failure && (
        <p className="border-b border-border px-4 py-2.5 text-xs text-destructive">
          {errorMessage(failure)}
        </p>
      )}

      <div className="divide-y divide-border">
        {visibleUsers.map((user) => (
          <UserRow
            key={user.id}
            user={user}
            grants={grantsByUser.get(user.id) ?? []}
            clients={clients.data ?? []}
            expanded={expanded === user.id}
            onToggle={() => setExpanded(expanded === user.id ? null : user.id)}
            busy={updateUser.isPending || grant.isPending || revoke.isPending}
            onRole={(role) => updateUser.mutate({ id: user.id, payload: { role } })}
            onActive={(isActive) => updateUser.mutate({ id: user.id, payload: { isActive } })}
            onRename={(displayName) =>
              updateUser.mutate({ id: user.id, payload: { displayName } })
            }
            onGrant={(clientId) => grant.mutate({ userId: user.id, clientId })}
            onRevoke={(clientId) => revoke.mutate({ userId: user.id, clientId })}
          />
        ))}

        {visibleUsers.length === 0 && (
          <p className="px-4 py-3 text-xs text-muted-foreground italic">
            {term ? 'No users match that search.' : 'No users yet.'}
          </p>
        )}
      </div>
    </section>
  );
}

function UserRow({
  user,
  grants,
  clients,
  expanded,
  onToggle,
  busy,
  onRole,
  onActive,
  onRename,
  onGrant,
  onRevoke,
}: {
  user: AdminUser;
  grants: ClientAccessGrant[];
  clients: ClientSummary[];
  expanded: boolean;
  onToggle: () => void;
  busy: boolean;
  onRole: (role: string | null) => void;
  onActive: (isActive: boolean) => void;
  onRename: (displayName: string) => void;
  onGrant: (clientId: string) => void;
  onRevoke: (clientId: string) => void;
}) {
  const grantedIds = new Set(grants.map((g) => g.clientId));
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(user.displayName);

  /**
   * Whether this person reads every client anyway.
   *
   * A curator does: the grants decide what a developer and a viewer may
   * read, and a curator is neither. So there is nothing to grant this
   * person, and the console does not offer to grant it.
   */
  const isCurator = canCurate(user.role);

  return (
    <div>
      {/*
        The name is the thing being looked up, so it keeps a floor and
        grows. The role dropdown and the buttons move to a second line on
        a narrow screen rather than crowding it out.
      */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        <button
          type="button"
          onClick={onToggle}
          className="min-w-0 grow basis-56 text-left"
        >
          <div className="flex min-w-0 items-center gap-2">
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 truncate text-[0.8125rem] font-medium text-foreground">
              {user.displayName}
            </span>
            {!user.isActive && (
              <Badge variant="warning" className="shrink-0">
                Deactivated
              </Badge>
            )}
            {user.roleOverridden && (
              <Badge variant="info" className="shrink-0">
                Role pinned
              </Badge>
            )}
          </div>
          <div className="truncate pl-5.5 text-2xs text-muted-foreground">{user.email}</div>
        </button>

        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">
          {renaming ? (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim()) onRename(name.trim());
                setRenaming(false);
              }}
            >
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                aria-label="Display name"
                className="h-7 w-32 sm:w-40"
                autoFocus
              />
              <Button type="submit" size="sm" variant="outline">
                Save
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setName(user.displayName);
                  setRenaming(false);
                }}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </form>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              title="Rename this user"
              disabled={busy}
              onClick={() => setRenaming(true)}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          )}

          <span className="tabular hidden w-40 shrink-0 text-right text-2xs whitespace-nowrap text-muted-foreground lg:inline">
            {plural(user.articleCount, 'article')} · {plural(user.verificationCount, 'verification')}
          </span>

          <SizedSelect
            className="w-32"
            value={user.role}
            disabled={busy}
            onChange={(event) => onRole(event.target.value)}
          >
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </SizedSelect>

          <Button
            size="sm"
            variant={user.isActive ? 'outline' : 'success'}
            disabled={busy}
            onClick={() => onActive(!user.isActive)}
          >
            {user.isActive ? 'Deactivate' : 'Reactivate'}
          </Button>

          {user.roleOverridden && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => onRole(null)}
            >
              Unpin
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="border-t border-border bg-surface px-4 py-3 pl-10">
          <h3 className="micro-label mb-2">Client access</h3>

          {/*
            A curator reads every client and project, so there is nothing
            to grant them. The list of clients with a plus against each
            would be asking for a grant that cannot change what this
            person may see.
          */}
          {isCurator ? (
            <p className="text-2xs text-muted-foreground">
              A curator reads every client and project, so there is nothing to grant.
              {grants.length > 0 && (
                <>
                  {' '}
                  The {plural(grants.length, 'grant')} this person holds come from an identity
                  provider group and are reconciled on every sign-in: change the group, not the
                  grant.
                </>
              )}
            </p>
          ) : (
            <>
              <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {clients.map((client) => {
                  const grant = grants.find((g) => g.clientId === client.id);
                  const isGranted = grantedIds.has(client.id);

                  return (
                    <div
                      key={client.id}
                      className="flex items-center gap-2 rounded-control border border-border bg-card px-2.5 py-1.5"
                    >
                      <span className="min-w-0 flex-1 truncate text-xs text-foreground">
                        {client.name}
                      </span>

                      {grant?.source === 'keycloak' ? (
                        <Badge variant="info">Keycloak</Badge>
                      ) : isGranted ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => onRevoke(client.id)}
                          title="Revoke this grant"
                        >
                          <Check className="h-3.5 w-3.5 text-success" />
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => onGrant(client.id)}
                          title="Grant access"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 text-2xs text-muted-foreground">
                Grants marked <span className="font-medium">Keycloak</span> come from an identity
                provider group and are reconciled on every sign-in: change the group, not the grant.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
