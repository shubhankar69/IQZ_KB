import { Injectable } from '@nestjs/common';
import {
  displayNameFor,
  slugify,
  type ArticleTagInput,
  type TagSource,
} from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ArticleTagRepository } from './article-tag.repository';
import { TagAliasRepository } from './tag-alias.repository';
import { TagRepository } from './tag.repository';

/**
 * Putting tags on an article.
 *
 * A tag can be written in three ways: the author picked it, the detector
 * proposed it and the author accepted it, or it was suggested and left
 * alone. The source travels with the link so the taxonomy can be audited
 * later. An auto-extracted error code is a different kind of claim from a
 * hand-typed one.
 */
@Injectable()
export class TagAssignmentService {
  constructor(
    private readonly tags: TagRepository,
    private readonly aliases: TagAliasRepository,
    private readonly articleTags: ArticleTagRepository,
  ) {}

  /**
   * Replace the tags on an article.
   *
   * Slugs that do not exist are created as free-form tags. Curated kinds
   * (technology, category, error_code, environment, layer) may only be
   * created by curators; an unknown tag created by a non-curator stays
   * free-form until a curator promotes it.
   *
   * Each tag carries its own source, because the source is a property of
   * the link rather than of the tag. An auto-extracted error code is a
   * machine's high-confidence claim and a hand-typed one is a person's,
   * and the taxonomy keeps them apart, so a tag that arrived by detection
   * and is merely being carried through an edit must not be relabelled as
   * the author's.
   */
  async setForArticle(
    user: AuthenticatedUser,
    articleId: string,
    tags: ArticleTagInput[],
  ): Promise<void> {
    /**
     * The tags are resolved first, and the links are replaced after.
     *
     * The links are replaced in one transaction: the article ends up with the
     * old set or the new one, never half of each. The tags are resolved
     * outside it, so a failure in between leaves a free-form tag that nothing
     * is filed under; the next save finds it and files it.
     */
    const links: Array<{ tagId: string; source: TagSource }> = [];

    for (const { slug: raw, source } of tags) {
      const slug = slugify(raw);
      if (!slug) continue;

      const existing = await this.tags.findBySlug(user, slug);
      if (existing) {
        links.push({ tagId: existing.id, source: source ?? 'author' });
        continue;
      }

      /**
       * An alias: a name that was merged into a canonical tag.
       *
       * A merge leaves the old name pointing at the tag it was folded into, so
       * `springboot` still means `spring-boot`. Without this the old name
       * would be found nowhere and a second, free-form `springboot` would be
       * created, which is the drift the alias exists to prevent.
       */
      const aliased = await this.aliases.findCanonicalId(user, slug);
      if (aliased) {
        links.push({ tagId: aliased, source: source ?? 'author' });
        continue;
      }

      const created = await this.tags.create(user, {
        slug,
        display_name: displayNameFor(slug),
        kind: 'freeform',
        is_canonical: false,
      });

      if (created.id) {
        links.push({ tagId: created.id, source: source ?? 'author' });
        continue;
      }

      // Lost a race against a concurrent insert. Read the winner.
      const raced = await this.tags.findBySlug(user, slug);
      if (raced) {
        links.push({ tagId: raced.id, source: source ?? 'author' });
      }
    }

    await this.articleTags.replaceForArticle(user, articleId, links);
  }
}
