import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { TAG_KIND_LABELS, type Tag, type TagKind } from '@iqz-kb/shared';
import { plural } from '../../lib/format';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Modal } from '../../components/ui/modal';
import { ConfirmPanel } from '../../components/ConfirmPanel';
import { SizedSelect } from '../../components/ui/sized-select';
import { TagFields } from './fields';
import { useRowSave } from './useRowSave';

/**
 * One tag in the taxonomy.
 *
 * It can be renamed, reclassified, promoted into a curated kind, or
 * deleted outright. A curated tag can be deleted only while nothing is
 * filed under it, which is why the API refuses the other case and says to
 * merge it instead.
 *
 * The confirmation is controlled from outside, so that a refusal keeps the
 * panel open with the reason on it. Closing it would hide the only
 * explanation of why the deletion did not happen.
 */
export function TagRow({
  tag,
  confirming,
  error,
  busy,
  onPromote,
  onRequestDelete,
  onConfirmDelete,
  onCancel,
  onUpdate,
}: {
  tag: Tag;
  /** Whether this row's deletion confirmation is open. */
  confirming: boolean;
  /** Why the deletion was refused, if it was. */
  error: string | null;
  /** Whether the deletion is in flight. */
  busy: boolean;
  onPromote: (id: string, kind: string) => void;
  /** Open the confirmation. Does not delete anything. */
  onRequestDelete: (id: string) => void;
  /** Delete, once the confirmation has been given. */
  onConfirmDelete: (id: string) => void;
  onCancel: () => void;
  onUpdate: (
    id: string,
    payload: { displayName?: string; slug?: string; kind?: string },
  ) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const { error: saveError, save } = useRowSave();

  const usage = tag.usageCount ?? 0;

  return (
    <>
      {/*
        The kind badge and the promote dropdown are the two widest things
        here. The name keeps a floor and grows into what is left, and the
        rest moves to a second line when there is not enough width for all
        of it on one.
      */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5">
        <span className="min-w-0 grow basis-40 truncate text-xs text-foreground">
          {tag.displayName}
        </span>
        <span className="hidden shrink-0 truncate font-mono text-2xs text-muted-foreground sm:inline">
          {tag.slug}
        </span>
        {tag.isCanonical ? (
          <Badge variant="primary" className="shrink-0">
            Canonical
          </Badge>
        ) : (
          <Badge variant="neutral" className="shrink-0">
            Free-form
          </Badge>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <span className="tabular w-16 text-right text-2xs text-muted-foreground">
            {plural(usage, 'article')}
          </span>

          {!tag.isCanonical && (
            <SizedSelect
              className="w-32"
              value=""
              onChange={(event) => {
                if (event.target.value) {
                  onPromote(tag.id, event.target.value);
                }
              }}
            >
              <option value="">Promote to…</option>
              {PROMOTABLE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {TAG_KIND_LABELS[kind]}
                </option>
              ))}
            </SizedSelect>
          )}

          <Button
            size="sm"
            variant="ghost"
            title="Edit this tag"
            onClick={() => setEditing(true)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>

          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            title="Delete this tag"
            disabled={busy}
            onClick={() => onRequestDelete(tag.id)}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {confirming && (
        <ConfirmPanel
          className="border-t border-border bg-destructive/5 px-4 py-2"
          description={
            usage === 0 ? (
              <>
                This removes{' '}
                <span className="font-medium text-foreground">{tag.displayName}</span> from the
                taxonomy. No article is filed under it, so nothing else changes. The removal is
                recorded against your name.
              </>
            ) : (
              <>
                This removes{' '}
                <span className="font-medium text-foreground">{tag.displayName}</span> and takes it
                off {plural(usage, 'article')}. The articles themselves are not affected. They
                just stop being filed under this tag. The removal is recorded against your name.
              </>
            )
          }
          confirmLabel="Delete tag"
          pendingLabel="Deleting…"
          pending={busy}
          onCancel={onCancel}
          onConfirm={() => onConfirmDelete(tag.id)}
        />
      )}

      {confirming && error && (
        <p className="border-t border-border bg-destructive/5 px-4 py-2 text-2xs text-destructive">
          {error}
        </p>
      )}

      {/*
        The edit form opens over the console.

        The row it belongs to stays where it was, so the tag being edited
        is still the tag under the panel.
      */}
      <Modal open={editing} title="Edit tag" onClose={() => setEditing(false)}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);

            void save(
              () =>
                onUpdate(tag.id, {
                  displayName: String(form.get('displayName') ?? ''),
                  slug: String(form.get('slug') ?? ''),
                  kind: String(form.get('kind') ?? 'freeform'),
                }),
              () => setEditing(false),
            );
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <TagFields tag={tag} idPrefix={`tag-${tag.id}`} />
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
            <Button type="submit" size="sm">
              Save tag
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

/** The kinds a free-form tag can be promoted to. */
const PROMOTABLE_KINDS = (Object.keys(TAG_KIND_LABELS) as TagKind[]).filter(
  (kind) => kind !== 'freeform',
);
