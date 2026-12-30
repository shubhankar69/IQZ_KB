import { useCallback, useState } from 'react';
import {
  defaultClassification,
  type Article,
  type DataClassification,
} from '@iqz-kb/shared';
import type { EditorTag } from '../components/TagEditor';

/**
 * The article form.
 *
 * One object holds the whole form, rather than fifteen separate pieces of
 * state. Fifteen `useState` calls means fifteen setters, and the effect
 * that copies a loaded article into them needs a ref to know it has
 * already run, which is a workaround for the shape of the state, not a
 * real requirement.
 *
 * The values are initialised once, from the article being edited. The
 * editor keys the form on the article's id, so a new article remounts the
 * form with the new values rather than copying them in afterwards.
 */

export interface ArticleFormValues {
  title: string;
  symptom: string;
  errorSignature: string;
  rootCause: string;
  solutionMd: string;
  classification: DataClassification;
  clientId: string;
  projectId: string;
  versionScope: string;
  tags: EditorTag[];
  editSummary: string;
}

/**
 * The form's starting values.
 *
 * An existing article supplies its own. A new one starts empty, with the
 * classification that follows from having a client, or not.
 */
function initialValues(
  article: Article | undefined,
  prefillErrorSignature = '',
): ArticleFormValues {
  if (!article) {
    return {
      title: '',
      symptom: '',
      errorSignature: prefillErrorSignature,
      rootCause: '',
      solutionMd: '',
      classification: defaultClassification(false),
      clientId: '',
      projectId: '',
      versionScope: '',
      tags: [],
      editSummary: '',
    };
  }

  return {
    title: article.title,
    symptom: article.symptom ?? '',
    errorSignature: article.errorSignature ?? '',
    rootCause: article.rootCause ?? '',
    solutionMd: article.solutionMd ?? '',
    classification: article.classification,
    clientId: article.clientId ?? '',
    projectId: article.projectId ?? '',
    versionScope: article.versionScope ?? '',
    tags: article.tags.map((tag) => ({
      slug: tag.slug,
      displayName: tag.displayName,
      kind: tag.kind,
      // The source travels with the tag through an edit. A tag the
      // detector found stays machine-sourced; re-saving the article does
      // not turn it into something the author typed.
      source: tag.source,
    })),
    editSummary: '',
  };
}

export function useArticleForm(article: Article | undefined, prefillErrorSignature = '') {
  const [values, setValues] = useState<ArticleFormValues>(() =>
    initialValues(article, prefillErrorSignature),
  );

  const set = useCallback(
    <K extends keyof ArticleFormValues>(key: K, value: ArticleFormValues[K]) => {
      setValues((current) => ({ ...current, [key]: value }));
    },
    [],
  );

  /**
   * The client changed, so the project did too: a project belongs to a
   * client, and naming one without its client is meaningless.
   */
  const setClient = useCallback((clientId: string) => {
    setValues((current) => ({
      ...current,
      clientId,
      projectId: '',
    }));
  }, []);

  /**
   * The classification follows the attribution, but only while the
   * article is being written. An existing article's classification is the
   * author's deliberate choice, and rewriting it behind their back would
   * silently change how the content is handled.
   */
  const effectiveClassification = useCallback(
    (isEdit: boolean): DataClassification => {
      if (isEdit) return values.classification;
      return defaultClassification(Boolean(values.clientId));
    },
    [values.classification, values.clientId],
  );

  const addTag = useCallback((tag: EditorTag) => {
    setValues((current) =>
      current.tags.some((existing) => existing.slug === tag.slug)
        ? current
        : { ...current, tags: [...current.tags, tag] },
    );
  }, []);

  const removeTag = useCallback((slug: string) => {
    setValues((current) => ({
      ...current,
      tags: current.tags.filter((tag) => tag.slug !== slug),
    }));
  }, []);

  const clearTags = useCallback(() => {
    setValues((current) => ({ ...current, tags: [] }));
  }, []);

  /**
   * Whether the form can be submitted.
   *
   * A title is the one thing an article cannot do without, and a project
   * without its client is not a valid attribution.
   */
  const canSubmit = useCallback(
    (isEdit: boolean): boolean => {
      if (!values.title.trim()) return false;
      if (!isEdit && values.projectId && !values.clientId) return false;
      return true;
    },
    [values.title, values.clientId, values.projectId],
  );

  return {
    values,
    set,
    setClient,
    effectiveClassification,
    addTag,
    removeTag,
    clearTags,
    canSubmit,
  };
}
