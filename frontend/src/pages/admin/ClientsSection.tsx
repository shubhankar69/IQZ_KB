import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { roleAtLeast, type ProjectSummary } from '../../shared';
import { api } from '../../lib/api';
import { useSession } from '../../lib/auth';
import { errorMessage } from '../../lib/errors';
import { queryKeys } from '../../lib/query-keys';
import { groupBy } from '../../lib/format';
import { matchesTerm } from '../../lib/search';
import { Button } from '../../components/ui/button';
import { Modal } from '../../components/ui/modal';
import { SearchField } from '../../components/ui/search-field';
import { Spinner } from '../../components/ui/spinner';
import { ClientFields } from './fields';
import { ClientTable } from './ClientTable';
import { useClientMutations } from './useClientMutations';
import { useClients } from '../../lib/queries/use-taxonomy';

/**
 * The clients and the projects under them.
 *
 * The curator's half of the admin console, open to editors as well as
 * administrators.
 */
export function ClientsSection({
  canManage,
}: {
  /**
   * Whether this reader may change a client or a project under it.
   *
   * The clients and the projects are the administrator's. An editor is
   * here to see which projects an article belongs to, and is offered
   * neither the pencil nor the bin.
   */
  canManage: boolean;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [term, setTerm] = useState('');

  const { user } = useSession();
  const isAdmin = roleAtLeast(user?.role ?? 'viewer', 'admin');

  /**
   * The clients.
   *
   * The console is a curator's console as well as an administrator's,
   * and the administrator's list is the one that carries the retired
   * clients, so it is the administrator's list an administrator gets.
   * An editor reads the ordinary catalogue instead, which for a curator
   * is every active client: the retired ones are the administrator's
   * business, being the ones an administrator restores.
   */
  const catalogue = useClients(!isAdmin);
  const retired = useQuery({
    queryKey: queryKeys.adminClients(),
    queryFn: () => api.adminClients(),
    enabled: isAdmin,
  });
  const clients = isAdmin ? retired : catalogue;

  const projects = useQuery({
    queryKey: queryKeys.projects(),
    queryFn: () => api.allProjects(),
  });

  const { createClient } = useClientMutations();

  if (clients.isLoading) return <Spinner className="mx-auto my-12" />;

  /**
   * A refused request is not an empty catalogue.
   *
   * The count and the empty message both say that there are no clients,
   * and a reader who was refused by the API would be told the knowledge
   * base holds none. The reason is shown instead.
   */
  if (clients.isError) {
    return (
      <section className="rounded-card border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
        The clients could not be loaded: {errorMessage(clients.error)}
      </section>
    );
  }

  const projectByClient = groupBy(
    projects.data ?? [],
    (project: ProjectSummary) => project.clientId,
  );

  /**
   * The search.
   *
   * It covers the clients and the projects under them, because the tab is
   * called "Clients & projects" and a project is often what somebody is
   * looking for. A client is kept when it matches or when one of its
   * projects does, and the projects shown under it are the ones that
   * match, unless the client matched in its own right, in which case its
   * projects are all still part of the answer.
   */
  const allClients = clients.data ?? [];

  const matchingProjects = (clientId: string) =>
    (projectByClient.get(clientId) ?? []).filter((project) =>
      matchesTerm(term, project.name, project.slug, project.description),
    );

  const filtered = allClients
    .map((client) => {
      const projects = matchingProjects(client.id);
      const clientMatches = matchesTerm(term, client.name, client.slug, client.description);

      return { client, projects: clientMatches ? (projectByClient.get(client.id) ?? []) : projects };
    })
    .filter(({ client, projects }) =>
      matchesTerm(term, client.name, client.slug, client.description) || projects.length > 0,
    );

  /**
   * The clients that are open.
   *
   * A client the reader opened themselves, and, while a search is on,
   * every client with a matching project under it. Otherwise the project
   * that matched would be hidden inside a collapsed row, and the search
   * would appear to have found nothing.
   */
  const expandedIds = new Set(expanded ? [expanded] : []);

  if (term) {
    for (const { client, projects } of filtered) {
      if (projects.length > 0) expandedIds.add(client.id);
    }
  }

  return (
    <section className="overflow-hidden rounded-card border border-border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
        <h2 className="micro-label">Clients</h2>
        <span className="tabular text-2xs text-muted-foreground">
          {term
            ? `${filtered.length} of ${allClients.length} clients`
            : `${allClients.length} client${allClients.length === 1 ? '' : 's'}`}
        </span>

        {/*
          The search takes the full width of the row on a phone. It is the
          only way to narrow a list of every client, so it should not be
          squeezed into whatever is left over.
        */}
        <SearchField
          className="w-full sm:ml-auto sm:w-56"
          value={term}
          onChange={setTerm}
          label="Search the clients and their projects"
          placeholder="Search clients and projects…"
        />

        {canManage && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              // The last refusal is not this one's reason.
              createClient.reset();
              setCreating(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            New client
          </Button>
        )}
      </div>

      {/*
        The form opens over the console rather than under the table.

        A table of clients is tall, and a form under it is a form at the
        bottom of the page: the reader has to find it again after every
        client they add. Over the console, the form is where they left
        it, and the console is where they came back to.
      */}
      <Modal
        open={creating}
        title="New client"
        description={
          <>
            The slug is the join between a client and a Keycloak group:{' '}
            <span className="font-mono">client-&lt;slug&gt;</span>. It cannot be changed later.
          </>
        }
        onClose={() => setCreating(false)}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);

            /**
             * The panel closes when the client is made, not when the
             * form is sent.
             *
             * A slug that is already taken comes back as a refusal,
             * and a panel that closes on a refusal takes the reason
             * away with it. Staying open leaves the reader with the
             * reason and the form they have to change.
             */
            createClient.mutate(
              {
                slug: String(form.get('slug') ?? ''),
                name: String(form.get('name') ?? ''),
                description: String(form.get('description') ?? ''),
                isActive: form.get('isActive') === 'on',
              },
              { onSuccess: () => setCreating(false) },
            );
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <ClientFields idPrefix="new-client" />
          </div>
          {createClient.isError && (
            <p className="mt-2 text-xs text-destructive">
              {errorMessage(createClient.error)}
            </p>
          )}
          <div className="mt-3 flex gap-1.5">
            <Button type="submit" size="sm" disabled={createClient.isPending}>
              {createClient.isPending ? 'Creating…' : 'Create client'}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setCreating(false)}>
              Cancel
            </Button>
          </div>
        </form>
      </Modal>

      <ClientTable
        clients={filtered.map(({ client }) => client)}
        projectsByClient={new Map(
          filtered.map(({ client, projects }) => [client.id, projects]),
        )}
        expanded={expandedIds}
        onToggle={setExpanded}
        canManage={canManage}
        emptyMessage={
          term ? 'No clients or projects match that search.' : 'No clients yet.'
        }
      />
    </section>
  );
}
