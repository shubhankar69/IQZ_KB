import { Injectable } from '@nestjs/common';
import { TAG_SIMILARITY_SUGGEST_THRESHOLD } from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { detectTags } from './tag.detector';
import type { DetectedTagWithExisting } from './tag.types';
import { TagRepository } from './tag.repository';

/**
 * Detecting tags in pasted text.
 *
 * Where a detected tag closely matches an existing canonical tag, the
 * canonical one is offered instead. This is the mechanism that stops
 * `springboot` and `spring-boot` from both existing.
 *
 * Detection is a suggestion, never a write: the author accepts or
 * dismisses each one. The only thing this service decides is *which*
 * suggestion to make.
 */
@Injectable()
export class TagDetectionService {
  constructor(private readonly tags: TagRepository) {}

  async detect(user: AuthenticatedUser, text: string): Promise<DetectedTagWithExisting[]> {
    const candidates = detectTags(text);
    if (candidates.length === 0) return [];

    const results: DetectedTagWithExisting[] = [];

    for (const candidate of candidates) {
      const exact = await this.tags.findBySlug(user, candidate.slug);

      if (exact) {
        results.push({
          ...candidate,
          slug: exact.slug,
          displayName: exact.display_name,
          existingTagId: exact.id,
        });
        continue;
      }

      const best = await this.tags.canonicalBySimilarity(user, candidate.slug);

      if (best && best.sim >= TAG_SIMILARITY_SUGGEST_THRESHOLD) {
        results.push({
          ...candidate,
          nearDuplicateOf: best.slug,
          nearDuplicateId: best.id,
        });
        continue;
      }

      results.push(candidate);
    }

    return results;
  }
}
