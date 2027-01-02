import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  canContribute,
  canDeEscalateClassification,
  canEditArticle,
  type Article,
  type ArticleSummary,
  type DetectedTag,
  type ProjectSummary,
  type Tag,
} from '../../shared';
import { useSession } from '../../lib/auth';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { articleKeys, tagKeys } from '../../lib/query-keys';
import { useArticleForm } from '../../hooks/useArticleForm';
import { useShortcutCommand } from '../../lib/shortcuts';
import { ArticleForm } from './ArticleForm';

/**
 * The editor's working half.
 *
 * It is a separate component from the page around it for one reason: it
 * owns the form's state, and that state has to start from the article
 * being edited. The page keys this component on the article's id, so a
 * freshly loaded article (or a revealed one) starts a new form with the
 * right values instead of copying them in afterwards.
 */
export function ArticleEditor({
  article,
  isEdit,
  prefillErrorSignature,
  clients,
  projects,
  taxonomy,
}: {
  /** The article being edited, if this is an edit. */
  article: Article | undefined;
  isEdit: boolean;
  /** The error signature carried over from a failed search. */
  prefillErrorSignature?: string;
  /** The clients the article may be attributed to. */
  clients: { id: string; name: string }[];
  /** The projects the article may be attributed to. */
  projects: ProjectSummary[];
  /** The tag taxonomy. */
  taxonomy: Tag[];
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useSession();

  const [detected, setDetected] = useState<Array<DetectedTag & { nearDuplicateOf?: string }>>([]);
  const [duplicates, setDuplicates] = useState<ArticleSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const form = useArticleForm(article, prefillErrorSignature ?? '');

  const detect = useMutation({
    mutationFn: (text: string) => api.detectTags(text),
    onSuccess: (results) => {
      setDetected(
        results.filter(
          (result) =>
            !form.values.tags.some((tag) => tag.slug === result.slug) && !result.nearDuplicateOf,
        ),
      );
    },
  });

  const duplicateCheck = useMutation({
    mutationFn: () => api.duplicateCheck(form.values.title, form.values.errorSignature),
    onSuccess: (results) => {
      // The duplicate check matches on title and error fingerprint, and the
      // article being edited matches itself. Reporting it as a duplicate of
      // itself is noise, so it is filtered out.
      setDuplicates(
        article ? results.filter((result) => result.id !== article.id) : results,
      );
    },
  });

  const save = useMutation({
    mutationFn: async ({ publish }: { publish: boolean }) => {
      const payload = {
        title: form.values.title.trim(),
        symptom: form.values.symptom,
        errorSignature: form.values.errorSignature,
        rootCause: form.values.rootCause,
        solutionMd: form.values.solutionMd,
        classification: form.classification,
        clientId: form.values.clientId || null,
        projectId: form.values.projectId || null,
        // `null` clears the field; `undefined` would mean "leave it as it
        // is", so an author who emptied the box could not remove it.
        versionScope: form.values.versionScope || null,
        tags: form.values.tags.map((tag) => ({
          slug: tag.slug,
          source: tag.source,
        })),
      };

      if (isEdit && article) {
        const updated = await api.updateArticle(article.id, {
          ...payload,
          editSummary: form.values.editSummary.trim() || undefined,
        });

        if (!publish) return updated;

        /**
         * Publishing a draft that was just revised.
         *
         * The revision is saved first, so what is published is what was
         * written here rather than the draft as it stood before. If the
         * publish fails the draft is still saved, and the reader is sent
         * to it with that said, rather than left on a form that would
         * save it all over again.
         */
        try {
          return await api.publishArticle(updated.id);
        } catch (err) {
          const reason = errorMessage(err);
          navigate(`/articles/${updated.slug}`, {
            state: {
              notice: `Saved, but publishing failed: ${reason} You can publish it from here.`,
              status: updated.status,
            },
          });
          return null;
        }
      }

      const created = await api.createArticle(payload);
      if (!publish) return created;

      /**
       * Publishing is a second step, because an article has to exist
       * before it can be published.
       *
       * If this fails the draft is still saved, and the reader is sent to
       * it with that said, rather than left on a form that would create a
       * second article if they pressed save again.
       */
      try {
        return await api.publishArticle(created.id);
      } catch (err) {
        const reason = errorMessage(err);
        navigate(`/articles/${created.slug}`, {
          state: {
            notice: `Saved as a draft, but publishing failed: ${reason} You can publish it from here.`,
            status: created.status,
          },
        });
        return null;
      }
    },
    onSuccess: (saved) => {
      /**
       * The editor is where articles are created and where their tags are
       * changed, so it is where the lists that carry articles and tags
       * have to be told. Every other article mutation invalidates them
       * and this one did not, which left the drafts badge, the drafts
       * page, the browse tree and the search facets showing what the
       * editor had just changed for as long as the cache lasted.
       */
      if (saved) {
        void queryClient.invalidateQueries({ queryKey: articleKeys.lists() });
        void queryClient.invalidateQueries({ queryKey: tagKeys.list() });
      }

      if (saved) void navigate(`/articles/${saved.slug}`, { state: { status: saved.status } });
    },
    onError: (err: Error) => setError(errorMessage(err)),
  });

  /**
   * Whether publishing is offered here.
   *
   * A new article can be published as it is written: that is what the
   * button has always done.
   *
   * A draft being revised can be published once the revision is saved.
   * That is the point of it: the person who finished somebody's draft
   * should not have to save it, go to the article page and press publish
   * there, having lost the thread of what they were writing.
   *
   * An article that is not a draft is not offered it. Revising a
   * published article leaves it published: the status is not the editor's
   * to change on the way past.
   *
   * Publishing from here saves the revision first, so it is offered to
   * the people who may revise the article: the author, or an editor. The
   * API checks this again on every call.
   */
  const mayPublish = isEdit
    ? article?.status === 'draft' &&
      canContribute(user?.role) &&
      canEditArticle(user?.role, user?.id, article.authorId)
    : canContribute(user?.role);

  /**
   * Saving, from the keyboard.
   *
   * The browser's own answer to Ctrl+S is to save the page as a file,
   * which is not what a writer in the middle of an article means. So
   * the editor takes the key, and only the editor: everywhere else it
   * is the browser's.
   *
   * The command saves what the Save button saves, which means it saves
   * nothing when the button is not offered: a form that is not ready
   * to be saved is not saved by a key either.
   */
  useShortcutCommand({
    id: 'editor.save',
    keys: ['Ctrl+s'],
    description: 'Save the draft',
    group: 'Writing',
    where: 'in the editor',
    run: () => {
      if (!form.canSubmit(isEdit)) return;

      save.mutate({ publish: false });
    },
  });

  /**
   * Publishing, from the keyboard.
   *
   * It publishes exactly what the Publish button publishes, and it is
   * offered when the button is: a revision of an article that is not a
   * draft does not publish itself.
   */
  useShortcutCommand({
    id: 'editor.publish',
    keys: ['Ctrl+Enter'],
    description: 'Publish the article',
    group: 'Writing',
    where: 'in the editor',
    when: () => mayPublish,
    run: () => {
      save.mutate({ publish: true });
    },
  });

  return (
    <ArticleForm
      values={form.values}
      set={form.set}
      setClient={form.setClient}
      classification={form.classification}
      classificationFloor={article?.classification ?? null}
      mayLowerClassification={canDeEscalateClassification(user?.role)}
      clients={clients}
      projects={projects}
      taxonomy={taxonomy}
      detected={detected}
      onAcceptDetected={(tag) =>
        form.addTag({
          slug: tag.slug,
          displayName: tag.displayName,
          kind: tag.kind,
          // The detector proposed this, so the link is machine-sourced.
          source: tag.source,
        })
      }
      onAddTag={(slug, displayName, kind) => form.addTag({ slug, displayName, kind })}
      onRemoveTag={form.removeTag}
      onClearTags={form.clearTags}
      onDetect={(text) => detect.mutate(text)}
      onDuplicateCheck={() => duplicateCheck.mutate()}
      duplicates={duplicates}
      onSubmit={() => save.mutate({ publish: false })}
      pending={save.isPending}
      onPublish={mayPublish ? () => save.mutate({ publish: true }) : undefined}
      publishPending={save.isPending && save.variables?.publish === true}
      error={error}
      isEdit={isEdit}
      canSubmit={form.canSubmit(isEdit)}
      restricted={Boolean(article?.contentRestricted)}
      submitLabel={isEdit ? 'Save changes' : 'Save draft'}
    />
  );
}
