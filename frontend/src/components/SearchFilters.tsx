import type {
  ClientSummary,
  DataClassification,
  ProjectSummary,
  SearchResponse,
} from '../shared';
import { CLASSIFICATION_SHORT_LABELS } from '../shared';
import { projectsForClient } from '../lib/queries/use-taxonomy';
import { cn } from '../lib/cn';

export interface ActiveFilters {
  clientId?: string;
  projectId?: string;
  tags: string[];
  /** Only the outdated articles. Absent means every article a search returns. */
  status?: 'outdated';
  /**
   * Only the articles handled this way.
   *
   * Absent means every classification this reader may name. `secret` is
   * one of them for a curator and for nobody else.
   */
  classification?: DataClassification;
}

/** A single radio row in the facet rail. */
function FacetRow({
  name,
  checked,
  onChange,
  label,
  count,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  count?: number;
}) {
  return (
    <label
      className={cn(
        'flex cursor-pointer items-center gap-2 rounded-control px-1.5 py-1 text-[0.8125rem] transition-colors duration-100 hover:bg-muted',
        checked ? 'font-medium text-foreground' : 'text-muted-foreground',
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        className="h-3.5 w-3.5"
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && (
        <span className="tabular text-2xs text-muted-foreground">{count}</span>
      )}
    </label>
  );
}

export function SearchFilters({
  facets,
  clients,
  projects,
  classifications,
  active,
  onChange,
}: {
  facets?: SearchResponse['facets'];
  clients: ClientSummary[];
  projects: ProjectSummary[];
  /**
   * The classifications this reader may filter by.
   *
   * The rail offers what the API will accept: a curator may filter for
   * `secret`, because a curator discovers every secret article, and
   * nobody else may. An option the API would refuse is not offered.
   */
  classifications: readonly DataClassification[];
  active: ActiveFilters;
  onChange: (next: ActiveFilters) => void;
}) {
  const hasFilters =
    Boolean(active.clientId) ||
    Boolean(active.projectId) ||
    Boolean(active.status) ||
    Boolean(active.classification) ||
    active.tags.length > 0;

  /**
   * The projects of the selected client.
   *
   * The list holds every project in the knowledge base: one cache entry
   * for all of them, filtered per client. Without this filter the rail
   * would offer projects belonging to other clients, and choosing one
   * would narrow a client to a project that is not in it: no results, and
   * a filter that looks broken.
   */
  const clientProjects = projectsForClient(projects, active.clientId ?? null);

  return (
    <aside className="sticky top-4 self-start rounded-card border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <h2 className="micro-label">Filters</h2>
        {hasFilters && (
          <button
            type="button"
            onClick={() =>
              onChange({
                tags: [],
                clientId: undefined,
                projectId: undefined,
                status: undefined,
                classification: undefined,
              })
            }
            className="text-2xs font-medium text-primary hover:underline"
          >
            Clear all
          </button>
        )}
      </div>

      {clients.length > 0 && (
        <section className="border-b border-border px-2 py-2.5">
          <h3 className="micro-label mb-1 px-1.5">Client</h3>
          <FacetRow
            name="client"
            checked={!active.clientId}
            onChange={() => onChange({ ...active, clientId: undefined, projectId: undefined })}
            label="All clients"
            count={facets?.clients.reduce((sum, f) => sum + f.count, 0)}
          />
          {clients.map((client) => (
            <FacetRow
              key={client.id}
              name="client"
              checked={active.clientId === client.id}
              onChange={() => onChange({ ...active, clientId: client.id, projectId: undefined })}
              label={client.name}
              count={facets?.clients.find((f) => f.id === client.id)?.count}
            />
          ))}
        </section>
      )}

      {active.clientId && clientProjects.length > 0 && (
        <section className="border-b border-border px-2 py-2.5">
          <h3 className="micro-label mb-1 px-1.5">Project</h3>
          <FacetRow
            name="project"
            checked={!active.projectId}
            onChange={() => onChange({ ...active, projectId: undefined })}
            label="All projects"
          />
          {clientProjects.map((project) => (
            <FacetRow
              key={project.id}
              name="project"
              checked={active.projectId === project.id}
              onChange={() => onChange({ ...active, projectId: project.id })}
              label={project.name}
            />
          ))}
        </section>
      )}

      {/*
        The status filter.

        An outdated article is demoted in the ranking rather than hidden,
        so a reader who wants to see what has gone stale has no way to ask
        for it. This is the way to ask, and it works before anything has
        been typed: on its own it lists the outdated articles.
      */}
      <section className="border-b border-border px-2 py-2.5">
        <h3 className="micro-label mb-1 px-1.5">Status</h3>
        <FacetRow
          name="status"
          checked={!active.status}
          onChange={() => onChange({ ...active, status: undefined })}
          label="All articles"
        />
        <FacetRow
          name="status"
          checked={active.status === 'outdated'}
          onChange={() => onChange({ ...active, status: 'outdated' })}
          label="Outdated only"
        />
      </section>

      {/*
        The classification filter.

        A classification says how an article is handled rather than who
        may read it: general knowledge, client internal, client
        confidential. A reader who wants to know how much of a client's
        detail is in the answers has no way to ask for it, and this is
        the way to ask.

        `secret` is offered to a curator and to nobody else. A secret
        article is discoverable by a curator and by its own author, and a
        curator is the one reader who holds the whole knowledge base, so
        the secret articles are a filter for them. The API refuses the
        value to everybody else, so the rail offers exactly what the API
        accepts.
      */}
      <section className="border-b border-border px-2 py-2.5">
        <h3 className="micro-label mb-1 px-1.5">Classification</h3>
        <FacetRow
          name="classification"
          checked={!active.classification}
          onChange={() => onChange({ ...active, classification: undefined })}
          label="All classifications"
        />
        {classifications.map((classification) => (
          <FacetRow
            key={classification}
            name="classification"
            checked={active.classification === classification}
            onChange={() => onChange({ ...active, classification })}
            label={CLASSIFICATION_SHORT_LABELS[classification]}
          />
        ))}
      </section>

      {facets && facets.tags.length > 0 && (
        <section className="px-2 py-2.5">
          <h3 className="micro-label mb-1.5 px-1.5">Tags</h3>
          <div className="flex flex-wrap gap-1 px-1.5">
            {facets.tags.map((tag) => {
              const activeTag = active.tags.includes(tag.slug);
              return (
                <button
                  key={tag.slug}
                  type="button"
                  onClick={() =>
                    onChange({
                      ...active,
                      tags: activeTag
                        ? active.tags.filter((t) => t !== tag.slug)
                        : [...active.tags, tag.slug],
                    })
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-chip border px-1.5 py-px text-2xs transition-colors duration-100',
                    activeTag
                      ? 'border-primary/40 bg-primary/10 font-medium text-primary'
                      : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                  )}
                >
                  {tag.displayName}
                  <span className="tabular opacity-70">{tag.count}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </aside>
  );
}
