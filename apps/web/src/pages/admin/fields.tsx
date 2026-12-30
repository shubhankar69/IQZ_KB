import {
  PROJECT_STATUSES,
  TAG_KINDS,
  TAG_KIND_LABELS,
  type ClientSummary,
  type ProjectSummary,
  type Tag,
} from '@iqz-kb/shared';
import { Field, Input, Select } from '../../components/ui/form';

/**
 * The fields a client has.
 *
 * Shared by the create form and the edit form, so the two cannot drift
 * apart. A client you can create with a field but not edit with one is a
 * trap.
 */
export function ClientFields({
  client,
  idPrefix,
}: {
  /** The client being edited. Omitted when creating. */
  client?: ClientSummary;
  idPrefix: string;
}) {
  const editing = Boolean(client);

  return (
    <>
      <Field label="Slug" htmlFor={`${idPrefix}-slug`}>
        <Input
          id={`${idPrefix}-slug`}
          name="slug"
          defaultValue={client?.slug ?? ''}
          placeholder="acme"
          required
          readOnly={editing}
          className={editing ? 'opacity-60' : undefined}
        />
      </Field>

      <Field label="Name" htmlFor={`${idPrefix}-name`}>
        <Input
          id={`${idPrefix}-name`}
          name="name"
          defaultValue={client?.name ?? ''}
          required
          placeholder="Acme Corporation"
        />
      </Field>

      <Field label="Description" htmlFor={`${idPrefix}-description`}>
        <Input
          id={`${idPrefix}-description`}
          name="description"
          defaultValue={client?.description ?? ''}
          placeholder="What they build"
        />
      </Field>

      {/*
        The field label points at the checkbox, so clicking the word
        "Active" toggles it. The control itself is wrapped in a span
        rather than a second label: nested labels are invalid, and the
        browser resolves them unpredictably.
      */}
      <Field label="Active" htmlFor={`${idPrefix}-active`}>
        <span className="flex items-center gap-2 py-1.5 text-xs text-foreground">
          <input
            id={`${idPrefix}-active`}
            type="checkbox"
            name="isActive"
            defaultChecked={client?.isActive !== false}
            className="h-3.5 w-3.5 accent-primary"
          />
          Active
        </span>
      </Field>
    </>
  );
}

/**
 * The fields a project has.
 *
 * Shared by the create form and the edit form, so the two cannot drift
 * apart. A project that can be created with a status but not edited with
 * one is a trap.
 */
export function ProjectFields({
  project,
  idPrefix,
}: {
  /** The project being edited. Omitted when creating. */
  project?: ProjectSummary;
  idPrefix: string;
}) {
  const editing = Boolean(project);

  return (
    <>
      <Field label="Slug" htmlFor={`${idPrefix}-slug`}>
        <Input
          id={`${idPrefix}-slug`}
          name="slug"
          defaultValue={project?.slug ?? ''}
          placeholder="checkout"
          required
          readOnly={editing}
          className={editing ? 'opacity-60' : undefined}
        />
      </Field>

      <Field label="Name" htmlFor={`${idPrefix}-name`}>
        <Input
          id={`${idPrefix}-name`}
          name="name"
          defaultValue={project?.name ?? ''}
          required
        />
      </Field>

      <Field label="Status" htmlFor={`${idPrefix}-status`}>
        <Select
          id={`${idPrefix}-status`}
          name="status"
          defaultValue={project?.status ?? 'active'}
        >
          {PROJECT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Description" htmlFor={`${idPrefix}-description`}>
        <Input
          id={`${idPrefix}-description`}
          name="description"
          defaultValue={project?.description ?? ''}
        />
      </Field>

      <Field label="Repository URL" htmlFor={`${idPrefix}-repo`}>
        <Input
          id={`${idPrefix}-repo`}
          name="repoUrl"
          defaultValue={project?.repoUrl ?? ''}
          placeholder="https://gitlab.internal/…"
        />
      </Field>

      <Field label="Tech stack" htmlFor={`${idPrefix}-stack`} hint="Comma separated">
        <Input
          id={`${idPrefix}-stack`}
          name="techStack"
          defaultValue={project?.techStack.join(', ') ?? ''}
        />
      </Field>
    </>
  );
}

/**
 * The fields a tag has.
 *
 * Shared by the create form and the edit form, so the two cannot drift
 * apart. A tag you can create with a field but not edit with one is a
 * trap.
 */
export function TagFields({
  tag,
  idPrefix,
}: {
  /** The tag being edited. Omitted when creating. */
  tag?: Tag;
  idPrefix: string;
}) {
  const editing = Boolean(tag);

  return (
    <>
      <Field label="Display name" htmlFor={`${idPrefix}-name`}>
        <Input
          id={`${idPrefix}-name`}
          name="displayName"
          defaultValue={tag?.displayName ?? ''}
          required
          placeholder="Spring Boot"
        />
      </Field>

      {/*
        The slug is the tag's address in filter URLs. It is editable while
        the tag is being created and read-only afterwards: changing it
        once the tag is in use would break the links people have shared.
        The API still accepts a slug change, for a curator fixing a typo
        before the tag spreads.
      */}
      <Field label="Slug" htmlFor={`${idPrefix}-slug`}>
        <Input
          id={`${idPrefix}-slug`}
          name="slug"
          defaultValue={tag?.slug ?? ''}
          required
          readOnly={editing}
          className={editing ? 'opacity-60' : undefined}
          placeholder="spring-boot"
        />
      </Field>

      <Field label="Kind" htmlFor={`${idPrefix}-kind`}>
        <Select
          id={`${idPrefix}-kind`}
          name="kind"
          defaultValue={tag?.kind ?? 'freeform'}
        >
          {TAG_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {TAG_KIND_LABELS[kind]}
            </option>
          ))}
        </Select>
      </Field>
    </>
  );
}
