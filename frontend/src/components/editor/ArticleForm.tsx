import { AlertTriangle } from 'lucide-react';
import {
  CLASSIFICATION_SENSITIVITY,
  type ArticleSummary,
  type DataClassification,
  type DetectedTag,
  type ProjectSummary,
  type Tag,
} from '../../shared';
import { CLASSIFICATION_OPTIONS } from '../../lib/lookups';
import { TagEditor } from '../TagEditor';
import { CodeEditor } from '../ui/code-editor';
import { MarkdownEditor } from '../ui/markdown-editor';
import { Button } from '../ui/button';
import { Field, Input, Select } from '../ui/form';
import { Panel } from '../ui/section';
import type { ArticleFormValues } from '../../hooks/useArticleForm';

/**
 * The article form.
 *
 * The panels are the shape of an article: where it belongs, what went
 * wrong, why and what to do, and how it is filed. Each one is a section
 * of the same form, so they are one component; the page around it deals
 * with loading the article and saving it.
 */
export function ArticleForm({
  values,
  set,
  setClient,
  classification,
  classificationFloor,
  mayLowerClassification,
  clients,
  projects,
  taxonomy,
  detected,
  onAcceptDetected,
  onAddTag,
  onRemoveTag,
  onClearTags,
  onDetect,
  onDuplicateCheck,
  duplicates,
  onSubmit,
  pending,
  onPublish,
  publishPending,
  error,
  isEdit,
  canSubmit,
  restricted,
  submitLabel,
}: {
  values: ArticleFormValues;
  set: <K extends keyof ArticleFormValues>(
    key: K,
    value: ArticleFormValues[K],
  ) => void;
  setClient: (clientId: string) => void;
  /** The classification to show, after the default that follows the attribution. */
  classification: DataClassification;
  /**
   * The classification the article carries today, when it is one being
   * revised. Lowering it is a curator's decision, so the options below it
   * are not offered to anybody else.
   */
  classificationFloor: DataClassification | null;
  /** Whether the person writing may lower the classification. */
  mayLowerClassification: boolean;
  clients: { id: string; name: string }[];
  projects: ProjectSummary[];
  taxonomy: Tag[];
  detected: Array<DetectedTag & { nearDuplicateOf?: string }>;
  onAcceptDetected: (tag: DetectedTag) => void;
  onAddTag: (slug: string, displayName: string, kind: string) => void;
  onRemoveTag: (slug: string) => void;
  onClearTags: () => void;
  onDetect: (text: string) => void;
  onDuplicateCheck: () => void;
  duplicates: ArticleSummary[];
  onSubmit: () => void;
  pending: boolean;
  /**
   * Publish a new article instead of saving it as a draft. Absent on an
   * edit, where saving leaves the status alone.
   */
  onPublish?: () => void;
  /** Whether the publish action is the one in flight. */
  publishPending: boolean;
  error: string | null;
  isEdit: boolean;
  canSubmit: boolean;
  restricted: boolean;
  submitLabel: string;
}) {
  // The project list follows the client. When the client changes, the
  // project does not survive it.
  const visibleProjects = projects.filter(
    (project) => !values.clientId || project.clientId === values.clientId,
  );

  /**
   * Whether a classification is one this person may not choose.
   *
   * Raising the classification is free to anybody who can write. Lowering
   * one is a curator's decision, and the API refuses it, so the option is
   * not offered to anybody else: a page that offers what the API will
   * refuse is a page that lies.
   */
  const lockedBelow = (option: DataClassification): boolean => {
    if (mayLowerClassification || classificationFloor === null) return false;
    return (
      CLASSIFICATION_SENSITIVITY[option] < CLASSIFICATION_SENSITIVITY[classificationFloor]
    );
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) onSubmit();
      }}
    >
      <Panel
        title="Where does this belong?"
        description="Attribution, not access: everyone can read every article."
      >
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field label="Client" htmlFor="client" hint="Leave empty for cross-client knowledge.">
            <Select
              id="client"
              value={values.clientId}
              onChange={(event) => setClient(event.target.value)}
            >
              <option value="">No client (cross-client knowledge)</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Project" htmlFor="project">
            <Select
              id="project"
              value={values.projectId}
              onChange={(event) => set('projectId', event.target.value)}
              disabled={!values.clientId}
            >
              <option value="">No project (the whole client)</option>
              {visibleProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field
          label="Classification"
          htmlFor="classification"
          hint="How the content is surfaced, not who may read it. Confidential and secret articles have their excerpt redacted in result lists; secret articles stay out of search results altogether, and revealing one is recorded in the audit log."
        >
          <Select
            id="classification"
            value={classification}
            onChange={(event) =>
              set('classification', event.target.value as DataClassification)
            }
          >
            {CLASSIFICATION_OPTIONS.map((option) => (
              <option
                key={option.value}
                value={option.value}
                disabled={lockedBelow(option.value)}
              >
                {option.label}
              </option>
            ))}
          </Select>

          {!mayLowerClassification && classificationFloor !== null && (
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              You can make this article more sensitive, but not less: lowering the
              classification of an existing article is an editor's or an
              administrator's decision.
            </p>
          )}
        </Field>
      </Panel>

      <Panel title="What went wrong?">
        <Field label="Title" htmlFor="title">
          <Input
            id="title"
            value={values.title}
            onChange={(event) => set('title', event.target.value)}
            onBlur={() => values.title.trim() && onDuplicateCheck()}
            placeholder="Phrased as a symptom, e.g. 'Connection pool exhausted under load'"
          />
        </Field>

        <Field
          label="Symptom"
          htmlFor="symptom"
          hint="What the developer actually sees. Paste the log output verbatim if there is one."
        >
          <CodeEditor
            id="symptom"
            value={values.symptom}
            onChange={(value) => set('symptom', value)}
            rows={6}
            softWrap
            mono={false}
            clipboard
            placeholder="What the developer actually sees."
          />
        </Field>

        <Field
          label="Error signature"
          htmlFor="errorSignature"
          hint="Line numbers are stripped when fingerprinting, so the same error matches across builds and environments."
        >
          <CodeEditor
            id="errorSignature"
            value={values.errorSignature}
            onChange={(value) => set('errorSignature', value)}
            onBlur={() => values.errorSignature.trim() && onDetect(values.errorSignature)}
            rows={10}
            clipboard
            placeholder={
              'java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available\n\tat com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:196)\n\tat com.acme.checkout.OrderService.reserve(OrderService.java:142)'
            }
          />
        </Field>
      </Panel>

      <Panel title="Why, and what to do">
        <Field label="Root cause" htmlFor="rootCause">
          <CodeEditor
            id="rootCause"
            value={values.rootCause}
            onChange={(value) => set('rootCause', value)}
            rows={6}
            softWrap
            mono={false}
            placeholder="The actual mechanism, not the symptom restated."
          />
        </Field>

        <Field
          label="Fix"
          htmlFor="solutionMd"
          hint="Markdown. Use the toolbar for formatting, or fenced code blocks for code."
        >
          <MarkdownEditor
            id="solutionMd"
            value={values.solutionMd}
            onChange={(value) => set('solutionMd', value)}
            rows={14}
            placeholder={
              'Steps to fix, in order. Use fenced code blocks for code:\n\n```java\n// the fix\n```'
            }
          />
        </Field>

        <Field
          label="Versions verified against"
          htmlFor="versionScope"
          hint="Comma separated. Used to warn readers that this fix may no longer apply."
        >
          <Input
            id="versionScope"
            value={values.versionScope}
            onChange={(event) => set('versionScope', event.target.value)}
            placeholder="Spring Boot 3.2.x, Hibernate 6.4, Postgres 15"
          />
        </Field>
      </Panel>

      <Panel title="Tags" meta={`${taxonomy.length} in the taxonomy`}>
        <TagEditor
          selected={values.tags}
          onAdd={onAddTag}
          onRemove={onRemoveTag}
          onClearAll={onClearTags}
          suggestions={taxonomy}
          detected={detected}
          onAcceptDetected={onAcceptDetected}
        />
      </Panel>

      {isEdit && (
        <Panel
          title="What changed?"
          description="Recorded against the version snapshot this save creates."
        >
          <Field
            label="Edit summary"
            htmlFor="editSummary"
            hint="One line on what this revision fixes. It is stored with the version, so a reader can tell at a glance whether an update is worth reading."
          >
            <Input
              id="editSummary"
              value={values.editSummary}
              onChange={(event) => set('editSummary', event.target.value)}
              placeholder="e.g. Corrected the pool size for Postgres 16"
            />
          </Field>
        </Panel>
      )}

      {duplicates.length > 0 && (
        <section className="mb-4 rounded-card border border-warning/40 bg-warning/5 p-4">
          <h3 className="mb-1 flex items-center gap-2 text-xs font-semibold text-foreground">
            <AlertTriangle className="h-4 w-4 text-warning" />
            Possible duplicates
          </h3>
          <p className="mb-2 text-xs text-muted-foreground">
            These look like the same problem. Adding to an existing article is usually better than
            creating a near-copy.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-xs">
            {duplicates.map((duplicate) => (
              <li key={duplicate.id}>
                <a href={`/articles/${duplicate.slug}`} className="text-primary hover:underline">
                  {duplicate.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {error && (
        <div className="mb-4 rounded-card border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive">
          {error}
        </div>
      )}

      {/*
        Enter submits the form, so the draft is what a stray key press
        saves. Publishing is the second button, and the primary one when it
        is there: it is what puts the article in search results, which is
        what most articles written here are for.
      */}
      <div
        data-editor-actions
        className="sticky bottom-0 flex items-center gap-4 border-t border-border bg-card py-3"
      >
        <Button
          type="submit"
          variant={onPublish ? 'secondary' : 'primary'}
          disabled={!canSubmit || pending || restricted}
        >
          {pending && !publishPending ? 'Saving…' : submitLabel}
        </Button>

        {onPublish && (
          <Button type="button" disabled={!canSubmit || pending || restricted} onClick={onPublish}>
            {publishPending ? 'Publishing…' : 'Publish'}
          </Button>
        )}
      </div>
    </form>
  );
}
