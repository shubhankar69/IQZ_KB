import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  displayNameFor,
  plural,
  slugify,
  type Tag,
  type TagKind,
  type IgnoredTagSimilarity,
  type TagNearDuplicate,
} from '../../shared';
import { ArticleTagRepository } from './article-tag.repository';
import { TagAliasRepository } from './tag-alias.repository';
import { TagRepository } from './tag.repository';
import { TagSimilarityRepository } from './tag-similarity.repository';
import { AuditService } from '../../db/audit.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { assertPatchNotEmpty } from '../../common/patch';
import { toTag } from './tag.mapper';

/**
 * Curating the taxonomy.
 *
 * Creating a tag directly, merging one into another, promoting a
 * free-form tag to a curated one, and listing the near-duplicates that
 * need a decision: these are the curator's tools, and they are the
 * mechanism that keeps the taxonomy from rotting. They are kept apart
 * from the read path because they are the only parts of the taxonomy that
 * change it.
 */
@Injectable()
export class TagTaxonomyService {
  constructor(
    private readonly tags: TagRepository,
    private readonly articleTags: ArticleTagRepository,
    private readonly aliases: TagAliasRepository,
    private readonly similarities: TagSimilarityRepository,
    private readonly audit: AuditService,
  ) {}

  /**
   * Create a tag directly.
   *
   * Tags are normally created as a side effect of writing an article, which
   * is fine for authors but leaves a curator no way to seed the taxonomy
   * before it is used. This is that way in.
   */
  async create(
    user: AuthenticatedUser,
    input: { slug?: string; displayName?: string; kind: TagKind },
  ): Promise<Tag> {
    const displayName = (input.displayName ?? '').trim();
    const slug = slugify(input.slug?.trim() || displayName);

    if (!slug) {
      throw new BadRequestException('A tag needs a name.');
    }

    const existing = await this.tags.findBySlug(user, slug);
    if (existing) {
      throw new BadRequestException(`A tag called "${slug}" already exists.`);
    }

    const created = await this.tags.create(user, {
      slug,
      display_name: displayName || displayNameFor(slug),
      kind: input.kind,
      // A curated kind implies a curated tag: the taxonomy only stays
      // clean if the curated kinds are the canonical ones.
      is_canonical: input.kind !== 'freeform',
    });

    const tag = toTag({
      id: created.id,
      slug,
      display_name: displayName || displayNameFor(slug),
      kind: input.kind,
      is_canonical: input.kind !== 'freeform',
    });

    await this.audit.recordSafely(user.id, 'tag.create', 'tag', tag.id, {
      slug: tag.slug,
      displayName: tag.displayName,
      kind: tag.kind,
    });

    return tag;
  }

  /**
   * Merge a tag into a canonical tag.
   *
   * This is the cleanup tool that keeps the taxonomy from rotting: a curator
   * sees two near-identical tags and folds one into the other, rewriting
   * every article reference in the process.
   */
  async merge(
    user: AuthenticatedUser,
    aliasTagId: string,
    canonicalTagId: string,
  ): Promise<void> {
    if (aliasTagId === canonicalTagId) {
      throw new BadRequestException('A tag cannot be merged into itself.');
    }

    const alias = await this.tags.findById(user, aliasTagId);
    const canonical = await this.tags.findById(user, canonicalTagId);

    if (!alias || !canonical) {
      throw new NotFoundException('One of the tags does not exist.');
    }

    const aliasTag = alias;
    const canonicalTag = canonical;

    /**
     * The target has to be a curated tag.
     *
     * Merging a canonical tag that has articles under it into a free-form
     * one would defeat the rule that refuses to delete such a tag: the
     * articles survive, but they end up filed under a tag that was never
     * curated, and the curated filter dimension now points at a
     * free-form tag. The refusal in `remove` exists to keep a curated
     * dimension meaningful; this is the same refusal by another route.
     */
    if (!canonicalTag.is_canonical) {
      throw new BadRequestException(
        `The tag "${canonicalTag.display_name}" is not curated, so it cannot be the target of a merge. ` +
          'Promote it first, or merge into a curated tag.',
      );
    }

    /**
     * The rewrite is one statement rather than a loop.
     *
     * Moving every article from the alias tag to the canonical one is a
     * single `INSERT ... SELECT`, and the conflict clause makes it
     * idempotent: an article that already carries the canonical tag is
     * left alone. A loop would issue one statement per article, which is
     * both slower and easier to get wrong partway through.
     *
     * The `source` travels with the link. It says how the tag came to be
     * on the article, and a merge does not change that: an auto-extracted
     * error code stays an auto-extracted error code. Relabelling it as
     * `author` would throw away the distinction between a machine-derived
     * tag and a hand-typed one, which is the whole reason the column
     * exists.
     */
    await this.articleTags.moveToCanonical(user, aliasTagId, canonicalTagId);

    /**
     * The alias, recorded by the slug that was merged away.
     *
     * The slug rather than the tag's id, because the tag row is about to
     * be deleted, and an alias that goes with it records nothing. The
     * point of the alias is that `springboot` still resolves to
     * `spring-boot` after the merge.
     */
    await this.aliases.create(user, aliasTag.slug, canonicalTagId);

    await this.tags.remove(user, aliasTagId);

    /**
     * The merge removes a tag as well as moving the articles, so it is
     * recorded. Without this, a tag could vanish from the taxonomy with
     * nothing saying how, and a merge is one of the two ways a tag
     * disappears.
     */
    await this.audit.recordSafely(user.id, 'tag.merge', 'tag', aliasTagId, {
      slug: aliasTag.slug,
      displayName: aliasTag.display_name,
      mergedInto: canonicalTag.slug,
      mergedIntoDisplayName: canonicalTag.display_name,
    });
  }

  /**
   * Edit a tag.
   *
   * Three things can change: the name a reader sees, the slug the tag is
   * addressed by, and its kind.
   *
   * The articles that carry the tag are unaffected by all three: they
   * reference the tag by id, not by name or slug. What a slug change does
   * affect is the filter URLs that name it, so it is a deliberate act
   * rather than a side effect.
   *
   * The kind and the canonical flag move together, under one rule: **a
   * curated kind implies a curated tag.** That is the same rule the
   * create path follows, and it is what keeps the taxonomy from filling
   * up with curated kinds that are not actually curated.
   *
   * The kind of a tag that articles are filed under cannot be changed at
   * all, for the same reason the delete path refuses to remove such a
   * tag: the articles would be left under a tag that is no longer what
   * it was.
   */
  async update(
    user: AuthenticatedUser,
    tagId: string,
    patch: { displayName?: string; slug?: string; kind?: TagKind },
  ): Promise<Tag> {
    const row = await this.tags.findById(user, tagId);
    if (!row) throw new NotFoundException('Tag not found');

    const update: Parameters<TagRepository['update']>[2] = {};

    if (patch.displayName !== undefined) {
      const displayName = patch.displayName.trim();
      if (!displayName) {
        throw new BadRequestException('A tag needs a name.');
      }
      update.display_name = displayName;
    }

    if (patch.slug !== undefined) {
      const slug = slugify(patch.slug);
      if (!slug) {
        throw new BadRequestException('A tag needs a slug.');
      }

      if (slug !== row.slug) {
        const taken = await this.tags.findBySlug(user, slug);
        if (taken) {
          throw new BadRequestException(`A tag called "${slug}" already exists.`);
        }
      }

      update.slug = slug;
    }

    if (patch.kind !== undefined) {
      /**
       * The kind of a tag that articles are filed under is not a curator's
       * to change.
       *
       * The rule the delete path follows is that a curated tag with
       * articles under it cannot go. Changing the kind is a way around
       * that rule: a curated tag that becomes free-form is no longer
       * curated, so the guard passes, the tag goes, and the articles are
       * left filed under a tag that appears in no taxonomy list. The
       * curated filter dimension points at a free-form tag, which is the
       * thing the guard exists to prevent.
       *
       * The kind carries the canonical flag with it, so a kind change is
       * also a change to that flag, and there is no separate way to
       * change the flag either.
       *
       * A patch that carries the kind the tag already has changes
       * nothing, and a rename that happens to carry the kind along with
       * it is still a rename. The refusal is for a change.
       */
      const changesKind = patch.kind !== row.kind;
      const changesCanonical = (patch.kind !== 'freeform') !== row.is_canonical;

      if (changesKind || changesCanonical) {
        const articleCount = await this.articleTags.countForTag(user, tagId);

        if (articleCount > 0) {
          throw new BadRequestException(
            `This tag has ${plural(articleCount, 'article')} filed under it, so its kind cannot be changed. ` +
              'Merge it into the tag that should replace it, or, if it is free-form, promote it to a curated kind.',
          );
        }
      }

      update.kind = patch.kind;
      // One rule: a curated kind implies a curated tag.
      update.is_canonical = patch.kind !== 'freeform';
    }

    /**
     * A patch that changes nothing is a mistake, not a no-op.
     *
     * The rule is the one the other two patch services follow, and it
     * lives in one place so that the three cannot drift apart.
     */
    assertPatchNotEmpty(update);

    const result = (await this.tags.update(user, tagId, update))!;

    await this.audit.recordSafely(user.id, 'tag.update', 'tag', tagId, {
      slug: result.slug,
      displayName: result.display_name,
      kind: result.kind,
      changed: Object.keys(update),
    });

    return toTag(result);
  }

  /**
   * Delete a tag.
   *
   * A tag is not content: deleting one leaves every article in place and
   * only removes the tag from them. The links cascade with the row.
   *
   * One case is refused: a **canonical** tag that articles are actually
   * filed under. Removing it would quietly un-file those articles and
   * leave a curated filter dimension pointing at nothing. Merging is the
   * better answer there: it moves the articles to the right tag rather
   * than dropping them out of the taxonomy, so the refusal says so.
   *
   * A free-form tag is safe to delete whatever it is attached to: it was
   * never curated, so nothing is lost but the stray label.
   *
   * The other case is an alias, and it applies to a free-form tag as
   * well. An alias records a spelling that resolves to this tag, and it
   * records the spelling rather than the row, so the alias survives the
   * deletion of the tag it names. A spelling that resolves to nothing
   * creates a brand new free-form tag the next time somebody types it,
   * and the article that mentions it is filed under a tag that appears
   * in no taxonomy list.
   */
  async remove(user: AuthenticatedUser, tagId: string): Promise<void> {
    const row = await this.tags.findById(user, tagId);
    if (!row) throw new NotFoundException('Tag not found');

    const articleCount = await this.articleTags.countForTag(user, tagId);

    if (row.is_canonical && articleCount > 0) {
      throw new BadRequestException(
        `This tag is curated and ${plural(articleCount, 'article')} are filed under it. ` +
          'Merge it into the tag that should replace it instead: that keeps the articles and moves them.',
      );
    }

    const aliases = await this.aliases.findForCanonical(user, tagId);

    if (aliases.length > 0) {
      throw new BadRequestException(
        `${plural(aliases.length, 'alias', 'aliases')} point at this tag: ${aliases.join(', ')}. ` +
          'They would resolve to nothing once the tag is gone, so remove them, or point them at the tag that should replace it, before deleting this tag.',
      );
    }

    await this.tags.remove(user, tagId);

    await this.audit.recordSafely(user.id, 'tag.delete', 'tag', tagId, {
      slug: row.slug,
      displayName: row.display_name,
      kind: row.kind,
      articleCount,
    });
  }

  /**
   * Promote a free-form tag to a canonical one of a given kind.
   */
  async promote(user: AuthenticatedUser, tagId: string, kind: TagKind): Promise<void> {
    /**
     * A promotion makes a tag curated, so it cannot make one free-form.
     *
     * The two are opposites. A free-form tag is a tag the detector
     * happened to invent and nobody has vouched for, and a curated one is
     * part of the taxonomy. A tag that is both is a tag whose curated
     * flag says nothing, and it passes the merge guard for a reason that
     * has nothing to do with the merge.
     */
    if (kind === 'freeform') {
      throw new BadRequestException(
        'Free-form is not a kind a tag can be promoted to: a promotion makes a tag curated, and a curated tag that is also free-form is a contradiction. ' +
          'Promote it to a curated kind, or leave it as it is.',
      );
    }

    const promoted = await this.tags.update(user, tagId, { kind, is_canonical: true });
    if (!promoted) {
      throw new NotFoundException('Tag not found');
    }

    /**
     * The promotion is recorded, like every other change to the taxonomy.
     *
     * A promotion is what turns a free-form tag into a curated one, and it
     * is the moment a name in the taxonomy starts to mean something
     * managed. It is exactly the kind of change the audit log exists to
     * record, and leaving it out made it invisible in the console.
     */
    const tag = await this.tags.findById(user, tagId);

    await this.audit.recordSafely(user.id, 'tag.promote', 'tag', tagId, {
      slug: tag?.slug,
      displayName: tag?.display_name,
      kind,
    });
  }

  /**
   * Free-form tags that closely resemble a canonical one.
   *
   * This is the taxonomy rot the admin console exists to clean up: two tags
   * that mean the same thing, each on a different set of articles, so a
   * search for one misses the other. The threshold here is deliberately
   * lower than the one used when suggesting a canonical tag to an author.
   * This list is a curator's worklist, and they should see the borderline
   * cases too.
   *
   * A pair a curator has already decided about is not asked about again:
   * the ignored ones are left out.
   */
  async nearDuplicates(): Promise<TagNearDuplicate[]> {
    const rows = await this.tags.nearDuplicates();

    return rows.map((row) => ({
      tag: toTag(row),
      canonical: toTag({
        id: row.canonical_id,
        slug: row.canonical_slug,
        display_name: row.canonical_display_name,
        kind: row.canonical_kind,
        is_canonical: row.canonical_is_canonical,
      }),
      similarity: Number(row.similarity),
    }));
  }

  /**
   * Record that a pair is not a duplicate worth merging.
   *
   * The pair leaves the worklist, and the decision is on the record, so
   * that the next curator to see it does not have to make the same
   * judgement again.
   */
  async ignoreSimilarity(
    user: AuthenticatedUser,
    tagId: string,
    canonicalTagId: string,
  ): Promise<void> {
    if (tagId === canonicalTagId) {
      throw new BadRequestException('A tag cannot resemble itself.');
    }

    const tag = await this.tags.findById(user, tagId);
    const canonicalTag = await this.tags.findById(user, canonicalTagId);

    if (!tag || !canonicalTag) {
      throw new NotFoundException('One of the tags does not exist.');
    }

    await this.similarities.ignore(user, tagId, canonicalTagId);

    await this.audit.recordSafely(user.id, 'tag.ignore_similarity', 'tag', tagId, {
      canonicalTagId,
      canonicalSlug: canonicalTag.slug,
    });
  }

  /**
   * Take a pair back off the ignored list.
   *
   * The row is kept (it is stamped, and the policies hide it) so that the
   * reversal is on the record too.
   */
  async unignoreSimilarity(
    user: AuthenticatedUser,
    tagId: string,
    canonicalTagId: string,
  ): Promise<void> {
    await this.similarities.unignore(user, tagId, canonicalTagId);

    await this.audit.recordSafely(user.id, 'tag.unignore_similarity', 'tag', tagId, {
      canonicalTagId,
    });
  }

  /**
   * The pairs a curator has decided to leave alone.
   *
   * They are listed so that the decision can be taken back: an ignore
   * that cannot be undone is a decision nobody can revisit.
   */
  async ignoredSimilarities(user: AuthenticatedUser): Promise<IgnoredTagSimilarity[]> {
    const rows = await this.similarities.list(user);

    return rows.map((row) => ({
      tag: toTag({
        id: row.free_id,
        slug: row.free_slug,
        display_name: row.free_display_name,
        kind: row.free_kind,
        is_canonical: row.free_is_canonical,
      }),
      canonical: toTag({
        id: row.canonical_id,
        slug: row.canonical_slug,
        display_name: row.canonical_display_name,
        kind: row.canonical_kind,
        is_canonical: row.canonical_is_canonical,
      }),
    }));
  }
}
