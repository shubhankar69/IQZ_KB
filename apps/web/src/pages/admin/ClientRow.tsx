import { useState } from 'react';
import { Building2, CircleSlash, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { ClientSummary, ProjectSummary } from '@iqz-kb/shared';
import { plural } from '../../lib/format';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Modal } from '../../components/ui/modal';
import { ConfirmPanel } from '../../components/ConfirmPanel';
import { ClientFields } from './fields';
import { ProjectForm } from './ProjectForm';
import { ProjectRow } from './ProjectRow';
import { useRowSave } from './useRowSave';

/**
 * One client, and the projects under it.
 *
 * A client with articles is retired rather than deleted: the foreign key
 * cascades, and the articles would go with it silently. The API refuses
 * the delete; this offers the alternative next to it.
 *
 * The three actions are icon-only, but the icons are kept distinct: a bin
 * and a box look alike at a glance, and the difference between them is
 * the difference between reversible and not. The tooltip says which is
 * which.
 */
export function ClientRow({
  client,
  projects,
  expanded,
  onToggle,
  canCurate,
  canManage,
  onUpdate,
  onDelete,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  createProjectError,
  pending,
}: {
  client: ClientSummary;
  projects: ProjectSummary[];
  expanded: boolean;
  onToggle: () => void;
  canCurate: boolean;
  /**
   * Whether this user may change or remove the client itself.
   *
   * Editing a client is an administrator's act. Creating a customer
   * organisation, or retiring one, is not the same kind of decision as
   * editing a project inside it. Projects are open to curators; clients
   * are not. The buttons are hidden rather than shown-then-refused.
   */
  canManage: boolean;
  onUpdate: (
    id: string,
    payload: { name?: string; description?: string; isActive?: boolean },
  ) => Promise<unknown>;
  onDelete: (id: string) => void;
  onCreateProject: (
    payload: {
      clientId: string;
      slug: string;
      name: string;
      description: string;
      repoUrl: string;
      techStack: string[];
      status: string;
    },
    /**
     * Called when the project has been made.
     *
     * The panel closes then, rather than when the form is sent, so that
     * a refusal leaves the panel open with the reason on it.
     */
    onSuccess?: () => void,
  ) => void;
  /** Why the last attempt at making a project was refused, if it was. */
  createProjectError: string | null;
  onUpdateProject: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      repoUrl?: string;
      techStack?: string[];
      status?: string;
    },
  ) => Promise<unknown>;
  onDeleteProject: (id: string) => void;
  pending: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [confirming, setConfirming] = useState<'delete' | 'retire' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { error: saveError, save } = useRowSave();

  const hasArticles = (client.articleCount ?? 0) > 0;

  return (
    <div>
      {/*
        The row is one line on a wide screen and two on a narrow one.

        Every action here is a button that refuses to shrink, so on a phone
        they take more room than the name does. The identity block keeps a
        floor (`basis-56`) and grows into whatever is left, and the actions
        are wrapped in a group so they move to the second line together
        rather than one at a time.
      */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
        <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />

        <div className="min-w-0 grow basis-56">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate text-[0.8125rem] font-medium text-foreground">
              {client.name}
            </span>
            <span className="shrink-0 truncate font-mono text-2xs text-muted-foreground">
              {client.slug}
            </span>
            {client.isActive === false && (
              <Badge variant="warning" className="shrink-0">
                Retired
              </Badge>
            )}
          </div>
          {client.description && (
            <div className="truncate text-2xs text-muted-foreground">{client.description}</div>
          )}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <span className="tabular text-2xs text-muted-foreground">
            {plural(projects.length, 'project')} · {plural(client.articleCount ?? 0, 'article')}
          </span>

          <Button size="sm" variant="ghost" onClick={onToggle}>
            {expanded ? 'Hide' : 'Projects'}
          </Button>

          {canManage && (
            <Button
              size="sm"
              variant="ghost"
              title="Edit this client"
              onClick={() => setEditing(true)}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          )}

          {canManage &&
            (client.isActive === false ? (
              <Button
                size="sm"
                variant="ghost"
                className="text-success hover:bg-success/10 hover:text-success"
                title="Put this client back into the filters"
                disabled={pending}
                onClick={() => void onUpdate(client.id, { isActive: true }).catch(() => {})}
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            ) : hasArticles ? (
              <Button
                size="sm"
                variant="ghost"
                className="text-warning hover:bg-warning/10 hover:text-warning"
                title="Retire this client: it keeps its articles but stops appearing in the filters"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  setConfirming('retire');
                }}
              >
                <CircleSlash className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                title="Delete this client"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  setConfirming('delete');
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            ))}
        </div>
      </div>

      {confirming === 'delete' && (
        <ConfirmPanel
          className="border-t border-border bg-surface px-4 py-2.5"
          description={
            <>
              This removes{' '}
              <span className="font-medium text-foreground">{client.name}</span> and its{' '}
              {plural(projects.length, 'project')} from the knowledge base. It has no articles, so
              nothing else goes with it. The removal is recorded against your name.
            </>
          }
          confirmLabel="Delete client"
          pendingLabel="Deleting…"
          pending={pending}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            onDelete(client.id);
            setConfirming(null);
          }}
        />
      )}

      {confirming === 'retire' && (
        <ConfirmPanel
          className="border-t border-border bg-surface px-4 py-2.5"
          description={
            <>
              This retires{' '}
              <span className="font-medium text-foreground">{client.name}</span>. It stops
              appearing in the filters and the client picker, but its{' '}
              {plural(client.articleCount ?? 0, 'article')} stay exactly where they are. You can
              restore it later.
            </>
          }
          confirmLabel="Retire client"
          pendingLabel="Retiring…"
          pending={pending}
          variant="warning"
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            void onUpdate(client.id, { isActive: false }).catch(() => {});
            setConfirming(null);
          }}
        />
      )}

      {error && (
        <p className="border-t border-border bg-destructive/5 px-4 py-2 text-2xs text-destructive">
          {error}
        </p>
      )}

      {/*
        The edit form opens over the console rather than under the row.

        A row is a line in a list, and the list is long. A form under the
        row is a form halfway down the page, and the row it belongs to is
        a screen away from it.
      */}
      <Modal open={editing} title="Edit client" onClose={() => setEditing(false)}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void save(
              () =>
                onUpdate(client.id, {
                  name: String(form.get('name') ?? ''),
                  description: String(form.get('description') ?? ''),
                  isActive: form.get('isActive') === 'on',
                }),
              () => setEditing(false),
            );
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <ClientFields client={client} idPrefix={`client-${client.id}`} />
          </div>

          {saveError && (
            <p
              role="alert"
              className="mt-3 rounded-control border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {saveError}
            </p>
          )}

          <div className="mt-3 flex gap-1.5">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? 'Saving…' : 'Save client'}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      </Modal>

      {expanded && (
        <div className="border-t border-border bg-surface px-4 py-2.5 pl-5 sm:pl-10">
          {projects.length === 0 && (
            <p className="text-xs text-muted-foreground italic">No projects yet.</p>
          )}

          {projects.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
              pending={pending}
              onUpdate={onUpdateProject}
              onDelete={onDeleteProject}
            />
          ))}

          {canCurate && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => setCreatingProject(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                New project
              </Button>

              <Modal
                open={creatingProject}
                title="New project"
                onClose={() => setCreatingProject(false)}
              >
                <ProjectForm
                  idPrefix={`new-project-${client.id}`}
                  submitLabel="Create project"
                  pending={pending}
                  error={createProjectError}
                  onCancel={() => setCreatingProject(false)}
                  onSubmit={(payload) => {
                    onCreateProject(
                      {
                        clientId: client.id,
                        ...payload,
                      },
                      () => setCreatingProject(false),
                    );
                  }}
                />
              </Modal>
            </>
          )}
        </div>
      )}
    </div>
  );
}
