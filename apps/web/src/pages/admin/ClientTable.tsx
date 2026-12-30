import type { ClientSummary, ProjectSummary } from '@iqz-kb/shared';
import { ClientRow } from './ClientRow';
import { useClientMutations } from './useClientMutations';
import { errorMessage } from '../../lib/errors';

/**
 * The list of clients, each of which can be expanded to show the
 * projects under it.
 *
 * The table itself does nothing but arrange the rows. Each row owns its
 * own state (which project is being edited, what is being confirmed)
 * because that state belongs to the row and not to the list.
 */
export function ClientTable({
  clients,
  projectsByClient,
  expanded,
  onToggle,
  canCurate,
  canManage,
  emptyMessage = 'No clients yet.',
}: {
  clients: ClientSummary[];
  projectsByClient: Map<string, ProjectSummary[]>;
  /** The clients that are open. */
  expanded: Set<string>;
  onToggle: (id: string | null) => void;
  canCurate: boolean;
  /** Whether this user may create, edit or retire the client itself. */
  canManage: boolean;
  /** What to say when the list is empty: the search may be why. */
  emptyMessage?: string;
}) {
  const {
    updateClient,
    deleteClient,
    createProject,
    updateProject,
    deleteProject,
  } = useClientMutations();

  const pending =
    updateClient.isPending ||
    deleteClient.isPending ||
    createProject.isPending ||
    updateProject.isPending ||
    deleteProject.isPending;

  /**
   * Why the last attempt at making a project was refused.
   *
   * The panel that holds the form shows it, so a project whose slug is
   * already taken in this client leaves the reader with the reason
   * rather than with nothing.
   */
  const createProjectError = createProject.isError ? errorMessage(createProject.error) : null;

  /**
   * Why the last attempt at changing a client or a project was refused.
   *
   * These mutations used to fail silently. The API refused the change,
   * the row went back to what it had been, and the administrator was
   * left with the impression that the change had been made. A retired
   * client that was not retired looks exactly like one that was.
   */
  const failure =
    updateClient.error ?? deleteClient.error ?? updateProject.error ?? deleteProject.error;

  if (clients.length === 0) {
    return <p className="px-4 py-3 text-xs text-muted-foreground italic">{emptyMessage}</p>;
  }

  return (
    <div className="divide-y divide-border">
      {failure && (
        <p className="px-4 py-2.5 text-xs text-destructive">{errorMessage(failure)}</p>
      )}

      {clients.map((client) => (
        <ClientRow
          key={client.id}
          client={client}
          projects={projectsByClient.get(client.id) ?? []}
          expanded={expanded.has(client.id)}
          onToggle={() => onToggle(expanded.has(client.id) ? null : client.id)}
          canCurate={canCurate}
          canManage={canManage}
          pending={pending}
          onUpdate={(id, payload) => updateClient.mutateAsync({ id, payload })}
          onDelete={(id) => deleteClient.mutate(id)}
          onCreateProject={(payload, onSuccess) => createProject.mutate(payload, { onSuccess })}
          onUpdateProject={(id, payload) => updateProject.mutateAsync({ id, payload })}
          onDeleteProject={(id) => deleteProject.mutate(id)}
          createProjectError={createProjectError}
        />
      ))}
    </div>
  );
}
