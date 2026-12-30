import type {
  DetectedTag,
  IgnoredTagSimilarity,
  Tag,
  TagNearDuplicate,
} from '@iqz-kb/shared';
import { del, get, patch, post } from './request';

/** A tag the detector proposes, plus what the taxonomy knows about it. */
type DetectedTagSuggestion = DetectedTag & { nearDuplicateOf?: string };

/**
 * The taxonomy.
 */
export const tagApi = {
  tags: () => get<Tag[]>('/tags'),

  createTag: (payload: { slug?: string; displayName?: string; kind: string }) =>
    post<Tag>('/tags', payload),

  nearDuplicateTags: () => get<TagNearDuplicate[]>('/tags/near-duplicates'),

  /**
   * The pairs a curator has decided are not duplicates.
   *
   * Listed so that the decision can be taken back.
   */
  ignoredTagSimilarities: () =>
    get<IgnoredTagSimilarity[]>('/tags/near-duplicates/ignored'),

  /**
   * Record that a pair is not a duplicate worth merging.
   *
   * The pair leaves the worklist.
   */
  ignoreTagSimilarity: (tagId: string, canonicalTagId: string) =>
    post<{ ok: boolean }>('/tags/near-duplicates/ignore', { tagId, canonicalTagId }),

  /**
   * Take a pair back off the ignored list.
   */
  unignoreTagSimilarity: (tagId: string, canonicalTagId: string) =>
    del<{ ok: boolean }>('/tags/near-duplicates/ignore', { tagId, canonicalTagId }),

  detectTags: (text: string) => post<DetectedTagSuggestion[]>('/tags/detect', { text }),

  mergeTags: (aliasTagId: string, canonicalTagId: string) =>
    post<{ ok: boolean }>('/tags/merge', { aliasTagId, canonicalTagId }),

  promoteTag: (tagId: string, kind: string) =>
    post<{ ok: boolean }>(`/tags/${encodeURIComponent(tagId)}/promote`, { kind }),

  /**
   * Edit a tag.
   *
   * Its display name, its slug, or its kind. The articles that carry it
   * are unaffected: they reference it by id.
   */
  updateTag: (
    tagId: string,
    payload: { displayName?: string; slug?: string; kind?: string },
  ) => patch<Tag>(`/tags/${encodeURIComponent(tagId)}`, payload),

  /**
   * Delete a tag.
   *
   * The articles survive: they stop being filed under this tag. The API
   * refuses a curated tag that articles are filed under; merge it into its
   * replacement instead.
   */
  deleteTag: (tagId: string) => del<{ ok: boolean }>(`/tags/${encodeURIComponent(tagId)}`),
};
