import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EyeOff, Merge, Plus, Undo2 } from 'lucide-react';
import {
  TAG_KINDS,
  TAG_KIND_LABELS,
  type IgnoredTagSimilarity,
  type Tag,
  type TagKind,
  type TagNearDuplicate,
} from '@iqz-kb/shared';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { invalidate } from '../../lib/query';
import { queryKeys, tagKeys } from '../../lib/query-keys';
import { groupBy } from '../../lib/format';
import { matchesTerm } from '../../lib/search';
import { Button } from '../../components/ui/button';
import { Field, Input, Select } from '../../components/ui/form';
import { Modal } from '../../components/ui/modal';
import { SearchField } from '../../components/ui/search-field';
import { Spinner } from '../../components/ui/spinner';
import { TagRow } from './TagRow';

/**
 * The tag taxonomy: the vocabulary articles are filed under.
 */
export function TaxonomySection() {
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  /** The tag whose deletion is open, if any. */
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [term, setTerm] = useState('');

  const tags = useQuery({ queryKey: queryKeys.tags(), queryFn: () => api.tags() });
  const nearDuplicates = useQuery({
    queryKey: queryKeys.nearDuplicateTags(),
    queryFn: () => api.nearDuplicateTags(),
  });
  const ignored = useQuery({
    queryKey: queryKeys.ignoredTagSimilarities(),
    queryFn: () => api.ignoredTagSimilarities(),
  });

  const createTag = useMutation({
    mutationFn: api.createTag,
    onSuccess: () => {
      invalidate(queryClient, [queryKeys.tags()]);
      setCreating(false);
    },
  });

  const mergeTag = useMutation({
    mutationFn: ({ alias, canonical }: { alias: string; canonical: string }) =>
      api.mergeTags(alias, canonical),
    onSuccess: () => {
      /**
       * A merge moves the articles.
       *
       * Every article summary carries the tags it is filed under, and
       * the search facets are counted from them, so a merge changes the
       * article lists and the search results exactly as a delete does.
       * The registry holds the three keys together for that reason, and
       * the merge used to invalidate only the first of them: the cards
       * kept showing the tag that had been merged away, and the facet
       * counts stayed wrong, until the reader happened to reload.
       */
      invalidate(queryClient, [...tagKeys.list(), queryKeys.nearDuplicateTags()]);
    },
  });

  /**
   * Record that a pair is not a duplicate worth merging.
   *
   * The pair leaves the worklist, and the decision is remembered, so the
   * next curator is not asked the same question.
   */
  const ignoreTag = useMutation({
    mutationFn: ({ tagId, canonicalTagId }: { tagId: string; canonicalTagId: string }) =>
      api.ignoreTagSimilarity(tagId, canonicalTagId),
    onSuccess: () => {
      invalidate(queryClient, [
        queryKeys.nearDuplicateTags(),
        queryKeys.ignoredTagSimilarities(),
      ]);
    },
  });

  /**
   * Take a pair back off the ignored list.
   */
  const unignoreTag = useMutation({
    mutationFn: ({ tagId, canonicalTagId }: { tagId: string; canonicalTagId: string }) =>
      api.unignoreTagSimilarity(tagId, canonicalTagId),
    onSuccess: () => {
      invalidate(queryClient, [
        queryKeys.nearDuplicateTags(),
        queryKeys.ignoredTagSimilarities(),
      ]);
    },
  });

  const promoteTag = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: string }) => api.promoteTag(id, kind),
    onSuccess: () =>
      /**
       * A promotion changes the kind, and the kind is what colours the
       * chip. Every article summary and every search result carries that
       * chip, so the lists change with it.
       */
      invalidate(queryClient, tagKeys.list()),
  });

  const deleteTag = useMutation({
    mutationFn: api.deleteTag,
    onSuccess: () => {
      setDeletingId(null);
      invalidate(queryClient, tagKeys.list());
    },
  });

  const updateTag = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: { displayName?: string; slug?: string; kind?: string };
    }) => api.updateTag(id, payload),
    onSuccess: () => invalidate(queryClient, tagKeys.list()),
  });

  if (tags.isLoading) return <Spinner className="mx-auto my-12" />;

  /**
   * The search.
   *
   * The tags are matched on their display name and their slug, and the
   * near-duplicate worklist is matched on the tag that resembles a curated
   * one: the thing somebody would be looking for.
   */
  const allTags = tags.data ?? [];

  const visibleTags = allTags.filter((tag) => matchesTerm(term, tag.displayName, tag.slug));

  const visibleNearDuplicates = (nearDuplicates.data ?? []).filter((pair) =>
    matchesTerm(term, pair.tag.displayName, pair.tag.slug, pair.canonical.displayName),
  );

  const visibleIgnored = (ignored.data ?? []).filter((pair) =>
    matchesTerm(term, pair.tag.displayName, pair.tag.slug, pair.canonical.displayName),
  );

  const byKind = groupBy(visibleTags, (tag: Tag) => tag.kind);

  /**
   * A refused change says so.
   *
   * Five of the six mutations used to fail silently: the API refused the
   * merge, the promotion or the edit, and the taxonomy went back to what
   * it had been with no message at all. A curator who merged two tags
   * and was refused saw the same page they had seen before.
   */
  const failure =
    mergeTag.error ?? ignoreTag.error ?? unignoreTag.error ?? promoteTag.error ?? updateTag.error;

  return (
    <div className="space-y-4">
      {failure && (
        <p className="rounded-control border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {errorMessage(failure)}
        </p>
      )}

      {visibleNearDuplicates.length > 0 && (
        <section className="overflow-hidden rounded-card border border-warning/40 bg-card">
          <div className="flex items-center gap-2 border-b border-border bg-warning/5 px-4 py-2.5">
            <Merge className="h-4 w-4 text-warning" />
            <h2 className="micro-label">Near-duplicate tags</h2>
            <span className="text-2xs text-muted-foreground">
              free-form tags that look like a curated one
            </span>
          </div>
          <div className="divide-y divide-border">
            {visibleNearDuplicates.map((pair) => (
              <NearDuplicateRow
                key={pair.tag.id}
                pair={pair}
                busy={mergeTag.isPending || ignoreTag.isPending}
                onMerge={() =>
                  mergeTag.mutate({ alias: pair.tag.id, canonical: pair.canonical.id })
                }
                onIgnore={() =>
                  ignoreTag.mutate({ tagId: pair.tag.id, canonicalTagId: pair.canonical.id })
                }
              />
            ))}
          </div>
        </section>
      )}

      {visibleIgnored.length > 0 && (
        <section className="overflow-hidden rounded-card border border-border bg-card">
          <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
            <EyeOff className="h-4 w-4 text-muted-foreground" />
            <h2 className="micro-label">Ignored</h2>
            <span className="text-2xs text-muted-foreground">
              pairs a curator decided are not duplicates
            </span>
          </div>
          <div className="divide-y divide-border">
            {visibleIgnored.map((pair) => (
              <IgnoredRow
                key={`${pair.tag.id}-${pair.canonical.id}`}
                pair={pair}
                busy={unignoreTag.isPending}
                onUndo={() =>
                  unignoreTag.mutate({
                    tagId: pair.tag.id,
                    canonicalTagId: pair.canonical.id,
                  })
                }
              />
            ))}
          </div>
        </section>
      )}

      <section className="overflow-hidden rounded-card border border-border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
          <h2 className="micro-label">Tags</h2>
          <span className="text-2xs text-muted-foreground">
            {term ? `${visibleTags.length} of ${allTags.length}` : `${allTags.length} in use`}
          </span>

          <SearchField
            className="w-full sm:ml-auto sm:w-56"
            value={term}
            onChange={setTerm}
            label="Search the tags"
            placeholder="Search tags…"
          />

          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            <Plus className="h-3.5 w-3.5" />
            New tag
          </Button>
        </div>

        {/*
          The form opens over the console rather than under the table.

          The taxonomy is a long list, and a form under it is a form at
          the bottom of the page.
        */}
        <Modal open={creating} title="New tag" onClose={() => setCreating(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              createTag.mutate({
                slug: String(form.get('slug') ?? ''),
                displayName: String(form.get('displayName') ?? ''),
                kind: String(form.get('kind') ?? 'freeform'),
              });
            }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Slug" htmlFor="tag-slug">
                <Input id="tag-slug" name="slug" placeholder="auto-filled" />
              </Field>
              <Field label="Display name" htmlFor="tag-name">
                <Input id="tag-name" name="displayName" placeholder="Spring Boot" />
              </Field>
              <Field label="Kind" htmlFor="tag-kind">
                <Select id="tag-kind" name="kind" defaultValue="technology">
                  {TAG_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {TAG_KIND_LABELS[kind]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {createTag.isError && (
              <p className="mt-2 text-xs text-destructive">{errorMessage(createTag.error)}</p>
            )}
            <div className="mt-3 flex gap-1.5">
              <Button type="submit" size="sm" disabled={createTag.isPending}>
                {createTag.isPending ? 'Creating…' : 'Create tag'}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setCreating(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Modal>

        <div className="divide-y divide-border">
          {[...byKind.entries()].map(([kind, list]) => (
            <div key={kind}>
              <div className="bg-surface px-4 py-1.5">
                <span className="text-2xs font-semibold tracking-[0.07em] text-muted-foreground uppercase">
                  {TAG_KIND_LABELS[kind as TagKind]}
                </span>
                <span className="tabular ml-2 text-2xs text-muted-foreground">{list.length}</span>
              </div>
              {list.map((tag) => (
                <TagRow
                  key={tag.id}
                  tag={tag}
                  confirming={deletingId === tag.id}
                  error={
                    deletingId === tag.id && deleteTag.isError
                      ? errorMessage(deleteTag.error)
                      : null
                  }
                  busy={deleteTag.isPending && deletingId === tag.id}
                  onPromote={(id, kind) => promoteTag.mutate({ id, kind })}
                  onRequestDelete={(id) => {
                    deleteTag.reset();
                    setDeletingId(id);
                  }}
                  onConfirmDelete={(id) => deleteTag.mutate(id)}
                  onCancel={() => {
                    setDeletingId(null);
                    deleteTag.reset();
                  }}
                  onUpdate={(id, payload) => updateTag.mutateAsync({ id, payload })}
                />
              ))}
            </div>
          ))}

          {visibleTags.length === 0 && (
            <p className="px-4 py-3 text-xs text-muted-foreground italic">
              {term ? 'No tags match that search.' : 'No tags yet.'}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

function NearDuplicateRow({
  pair,
  busy,
  onMerge,
  onIgnore,
}: {
  pair: TagNearDuplicate;
  busy: boolean;
  onMerge: () => void;
  onIgnore: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
      <div className="min-w-0 grow basis-56">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <span className="min-w-0 truncate font-medium text-foreground">
            {pair.tag.displayName}
          </span>
          <span className="shrink-0 truncate font-mono text-2xs text-muted-foreground">
            {pair.tag.slug}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-2xs text-muted-foreground">
          <span>resembles</span>
          <span className="min-w-0 truncate font-medium text-foreground">
            {pair.canonical.displayName}
          </span>
          <span className="shrink-0 font-mono">{pair.canonical.slug}</span>
          <span className="tabular shrink-0">{Math.round(pair.similarity * 100)}% alike</span>
        </div>
      </div>

      {/*
        Two answers, and both of them are decisions.

        Merging is the one that changes something: the articles under the
        free-form tag are moved to the curated one. Ignoring is the other:
        the pair is not a duplicate, and saying so keeps the worklist
        asking about something worth asking about.

        The merge button names the tag it merges into, so it is as wide as
        that name. On a narrow screen it takes the full width of the row
        rather than being clipped.
      */}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={onIgnore}>
          <EyeOff className="h-3.5 w-3.5" />
          Ignore
        </Button>

        <Button
          size="sm"
          variant="outline"
          className="max-w-full whitespace-normal"
          disabled={busy}
          onClick={onMerge}
        >
          <Merge className="h-3.5 w-3.5" />
          Merge into {pair.canonical.displayName}
        </Button>
      </div>
    </div>
  );
}

/**
 * A pair somebody has already decided about.
 *
 * It is kept so that the decision can be taken back. An ignore that
 * cannot be undone is a decision nobody can revisit.
 */
function IgnoredRow({
  pair,
  busy,
  onUndo,
}: {
  pair: IgnoredTagSimilarity;
  busy: boolean;
  onUndo: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
      <div className="min-w-0 grow basis-56">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <span className="min-w-0 truncate font-medium text-foreground">
            {pair.tag.displayName}
          </span>
          <span className="shrink-0 truncate font-mono text-2xs text-muted-foreground">
            {pair.tag.slug}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-2xs text-muted-foreground">
          <span>does not resemble</span>
          <span className="min-w-0 truncate font-medium text-foreground">
            {pair.canonical.displayName}
          </span>
          <span className="shrink-0 font-mono">{pair.canonical.slug}</span>
        </div>
      </div>

      <Button
        size="sm"
        variant="ghost"
        className="ml-auto"
        disabled={busy}
        onClick={onUndo}
      >
        <Undo2 className="h-3.5 w-3.5" />
        Undo
      </Button>
    </div>
  );
}
