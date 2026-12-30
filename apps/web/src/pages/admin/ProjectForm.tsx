import type { ProjectSummary } from '@iqz-kb/shared';
import { Button } from '../../components/ui/button';
import { ProjectFields } from './fields';

/**
 * The project form.
 *
 * One form for creating a project and one for editing it. They used to
 * be written out separately and drifted (a field added to one and not
 * the other), so they are the same component with a different heading
 * and a different submit label.
 */
export function ProjectForm({
  project,
  idPrefix,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  /** The project being edited. Omitted when creating. */
  project?: ProjectSummary;
  idPrefix: string;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (payload: {
    slug: string;
    name: string;
    description: string;
    repoUrl: string;
    techStack: string[];
    status: string;
  }) => void;
  onCancel: () => void;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);

        onSubmit({
          slug: String(form.get('slug') ?? ''),
          name: String(form.get('name') ?? ''),
          description: String(form.get('description') ?? ''),
          repoUrl: String(form.get('repoUrl') ?? ''),
          techStack: String(form.get('techStack') ?? '')
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean),
          status: String(form.get('status') ?? 'active'),
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <ProjectFields project={project} idPrefix={idPrefix} />
      </div>

      {error && <p className="mt-2 text-2xs text-destructive">{error}</p>}

      <div className="mt-3 flex gap-1.5">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? 'Saving…' : submitLabel}
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
