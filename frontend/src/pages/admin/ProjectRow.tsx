import { useState } from 'react';
import { Folder, Pencil, Trash2 } from 'lucide-react';
import type { ProjectSummary } from '../../shared';
import { Button } from '../../components/ui/button';
import { Modal } from '../../components/ui/modal';
import { ConfirmPanel } from '../../components/ConfirmPanel';
import { ProjectForm } from './ProjectForm';
import { useRowSave } from './useRowSave';

/**
 * One project under a client.
 *
 * A project that still has articles cannot be deleted (the foreign key
 * cascades, and the articles would go with it) so the button says so
 * rather than letting the API refuse.
 */
export function ProjectRow({
  project,
  onUpdate,
  onDelete,
  pending,
  canManage,
}: {
  project: ProjectSummary;
  onUpdate: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      repoUrl?: string;
      techStack?: string[];
      status?: string;
    },
  ) => Promise<unknown>;
  onDelete: (id: string) => void;
  pending: boolean;
  /**
   * Whether this reader may change the project.
   *
   * A project is the administrator's, like the client it hangs off. An
   * editor is here to see which projects an article belongs to, and the
   * buttons are hidden rather than shown-then-refused.
   */
  canManage: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { error: saveError, save } = useRowSave();

  const hasArticles = (project.articleCount ?? 0) > 0;

  return (
    <div className="border-b border-border last:border-b-0">
      {/*
        The same shape as a client row: the name keeps a floor and grows,
        and the metadata and the actions move to a second line when there
        is not enough width for all of them.
      */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
        <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 grow basis-40 truncate text-xs text-foreground">
          {project.name}
        </span>
        <span className="hidden shrink-0 truncate font-mono text-2xs text-muted-foreground sm:inline">
          {project.slug}
        </span>
        {project.techStack.length > 0 && (
          <span className="hidden text-2xs text-muted-foreground lg:inline">
            {project.techStack.join(', ')}
          </span>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <span className="tabular w-12 text-right text-2xs text-muted-foreground">
            {project.articleCount ?? 0}
          </span>
          {canManage && (
            <>
              <Button
                size="sm"
                variant="ghost"
                title="Edit this project"
                onClick={() => setEditing(true)}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                title={
                  hasArticles
                    ? 'This project still has articles attached: deleting it would take them with it'
                    : 'Delete this project'
                }
                disabled={pending || hasArticles}
                onClick={() => setConfirming(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
        </div>
      </div>

      {/*
        The edit form opens over the console, for the same reason the
        client's does: a form under a row in a long list is a form the
        reader has to go and find.
      */}
      <Modal open={editing} title="Edit project" onClose={() => setEditing(false)}>
        <ProjectForm
          project={project}
          idPrefix={`project-${project.id}`}
          submitLabel="Save project"
          pending={pending}
          error={saveError}
          onCancel={() => setEditing(false)}
          onSubmit={(payload) => {
            void save(
              () => onUpdate(project.id, payload),
              () => setEditing(false),
            );
          }}
        />
      </Modal>

      {confirming && (
        <ConfirmPanel
          className="mb-2 rounded-control border border-destructive/40 bg-destructive/5 px-2.5 py-2"
          description={
            <>
              This removes{' '}
              <span className="font-medium text-foreground">{project.name}</span> from the
              knowledge base. It has no articles, so nothing else goes with it. The removal is
              recorded against your name.
            </>
          }
          confirmLabel="Delete project"
          pendingLabel="Deleting…"
          pending={pending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            onDelete(project.id);
            setConfirming(false);
          }}
        />
      )}
    </div>
  );
}
