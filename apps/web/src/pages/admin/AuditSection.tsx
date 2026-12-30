import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AUDIT_ENTITY_TYPES, type AuditEntry } from '@iqz-kb/shared';
import { api } from '../../lib/api';
import { queryKeys } from '../../lib/query-keys';
import { Button } from '../../components/ui/button';
import { Field, Input, Select } from '../../components/ui/form';
import { Spinner } from '../../components/ui/spinner';
import { RelativeTime } from '../../components/ui/relative-time';

/**
 * The audit log: who did what, and when.
 *
 * Administrator-only.
 */
export function AuditSection() {
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(0);
  const limit = 50;

  const log = useQuery({
    queryKey: queryKeys.auditLog({ action, entityType, offset: page * limit }),
    queryFn: () =>
      api.auditLog({
        action: action || undefined,
        entityType: entityType || undefined,
        limit,
        offset: page * limit,
      }),
  });

  return (
    <section className="overflow-hidden rounded-card border border-border bg-card">
      <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-2.5">
        <div className="w-full sm:w-48">
          <Field label="Action" htmlFor="audit-action">
            <Input
              id="audit-action"
              value={action}
              placeholder="article.publish"
              onChange={(event) => {
                setAction(event.target.value);
                setPage(0);
              }}
            />
          </Field>
        </div>
        <div className="w-full sm:w-40">
          <Field label="Entity type" htmlFor="audit-entity">
            <Select
              id="audit-entity"
              value={entityType}
              onChange={(event) => {
                setEntityType(event.target.value);
                setPage(0);
              }}
            >
              <option value="">All</option>
              {AUDIT_ENTITY_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <span className="tabular pb-3.5 text-2xs text-muted-foreground sm:ml-auto">
          {log.data?.total ?? 0} entries
        </span>
      </div>

      {log.isLoading ? (
        <Spinner className="my-10" />
      ) : (
        <div className="divide-y divide-border">
          {log.data?.entries.map((entry) => (
            <AuditRow key={entry.id} entry={entry} />
          ))}
          {log.data?.entries.length === 0 && (
            <p className="px-4 py-3 text-xs text-muted-foreground italic">No entries.</p>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-border px-4 py-2">
        <Button
          size="sm"
          variant="outline"
          disabled={page === 0}
          onClick={() => setPage((p) => Math.max(0, p - 1))}
        >
          Previous
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!log.data || (page + 1) * limit >= log.data.total}
          onClick={() => setPage((p) => p + 1)}
        >
          Next
        </Button>
        <span className="tabular ml-auto text-2xs text-muted-foreground">
          {page * limit + 1}–{Math.min((page + 1) * limit, log.data?.total ?? 0)}
        </span>
      </div>
    </section>
  );
}

function AuditRow({ entry }: { entry: AuditEntry }) {
  const meta = useMemo(() => JSON.stringify(entry.meta ?? {}), [entry.meta]);

  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2">
      {/*
        An audit row is five columns wide, which is more than a phone has.

        On a phone the action and the entity move onto their own lines,
        which is why they grow into the space rather than holding a fixed
        width. On a wide screen they are columns again: the action keeps
        its width so the entries line up down the log, and only the entity
        takes whatever is left.
      */}
      <RelativeTime
        value={entry.createdAt}
        className="tabular w-20 shrink-0 text-2xs text-muted-foreground sm:w-24"
      />
      <span className="min-w-0 truncate text-2xs text-foreground sm:w-32 sm:shrink-0">
        {entry.actorName ?? 'system'}
      </span>
      <span className="min-w-0 grow basis-32 truncate font-mono text-2xs text-primary sm:w-40 sm:grow-0 sm:shrink-0 sm:basis-auto">
        {entry.action}
      </span>
      <span className="min-w-0 grow basis-48 truncate text-2xs text-muted-foreground sm:basis-auto">
        {entry.entityLabel ?? entry.entityId ?? 'None'}
      </span>
      <span className="hidden max-w-[280px] truncate font-mono text-2xs text-muted-foreground lg:block">
        {meta}
      </span>
    </div>
  );
}
