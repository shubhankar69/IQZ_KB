import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsString, IsUUID, MaxLength } from 'class-validator';
import { Optional } from '../../common/decorators/optional.decorator';
import { TAG_KINDS, type TagKind } from '@iqz-kb/shared';

/**
 * The taxonomy's HTTP contract.
 */

/** The text to look for tags in. */
export class DetectTagsDto {
  @ApiProperty({
    description:
      'The text to look for tags in. It is scanned for exception names, ' +
      'error codes and technology names, and every candidate that is found ' +
      'is resolved against the taxonomy.',
    maxLength: 100_000,
    example:
      'java.lang.NullPointerException: cannot invoke "Order.total()" because "order" is null\n\tat com.example.Checkout.run(Checkout.java:42)',
  })
  @IsString()
  @MaxLength(100_000)
  text!: string;
}

/** Two tags, and which one wins. */
export class MergeTagsDto {
  @ApiProperty({
    description:
      'The tag that goes away. Every article filed under it is filed under ' +
      'the canonical tag instead.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @IsUUID()
  aliasTagId!: string;

  @ApiProperty({
    description:
      'The tag that stays. It has to be a curated tag: a free-form tag ' +
      'cannot be the target of a merge.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @IsUUID()
  canonicalTagId!: string;
}

/**
 * A pair that is not a duplicate worth merging.
 *
 * The same shape as a merge (two tags) but the other way round: this one
 * says to leave them apart.
 */
export class TagSimilarityDto {
  /** The free-form tag that resembles the curated one. */
  @ApiProperty({
    description: 'The free-form tag that resembles the curated one.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @IsUUID()
  tagId!: string;

  /** The curated tag it resembles. */
  @ApiProperty({
    description: 'The curated tag it resembles.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @IsUUID()
  canonicalTagId!: string;
}

/** The kind a free-form tag is promoted to. */
export class PromoteTagDto {
  @ApiProperty({
    description:
      'The kind to promote the tag to. Promoting a tag makes it curated: ' +
      'it stops being a free-form tag that the detector happened to ' +
      'invent and becomes part of the taxonomy.',
    enum: [...TAG_KINDS],
    example: 'technology',
  })
  @IsIn(TAG_KINDS as unknown as string[])
  kind!: TagKind;
}

/**
 * Create a tag directly.
 *
 * Curated kinds only: a free-form tag is created as a side effect of
 * writing an article, where the author has no say over the taxonomy.
 */
export class CreateTagDto {
  /** The slug. Derived from the display name when omitted. */
  @ApiPropertyOptional({
    description:
      "The tag's slug. It is derived from the display name when it is " +
      'left out, and it is what a filter URL names the tag by.',
    maxLength: 60,
    example: 'spring-boot',
  })
  @Optional()
  @IsString()
  @MaxLength(60)
  slug?: string;

  @ApiPropertyOptional({
    description:
      'The name a reader sees. It is derived from the slug when it is ' +
      'left out. A tag with neither a name nor a slug is refused with a ' +
      '400.',
    maxLength: 120,
    example: 'Spring Boot',
  })
  @Optional()
  @IsString()
  @MaxLength(120)
  displayName?: string;

  @ApiProperty({
    description:
      'What the tag classifies. `freeform` is what the detector and the ' +
      'authors invent; the rest are curated.',
    enum: [...TAG_KINDS],
    example: 'technology',
  })
  @IsIn(TAG_KINDS as unknown as string[])
  kind!: TagKind;
}

/**
 * An edit to a tag.
 *
 * The display name is what a reader sees, so fixing a typo in it is the
 * common case. The slug is the tag's address in filter URLs, and the
 * kind is what decides whether it is curated or free-form.
 */
export class UpdateTagDto {
  @ApiPropertyOptional({
    description: 'The name a reader sees.',
    maxLength: 120,
    example: 'Spring Boot',
  })
  @Optional()
  @IsString()
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional({
    description:
      "The tag's address in filter URLs. A slug that is already taken is " +
      'refused with a 400.',
    maxLength: 60,
    example: 'spring-boot',
  })
  @Optional()
  @IsString()
  @MaxLength(60)
  slug?: string;

  /**
   * Optional, like every other field here: a patch that renames a tag
   * without touching its kind must be accepted.
   */
  @ApiPropertyOptional({
    description:
      'What the tag classifies. A patch that carries none of the three ' +
      'fields is refused with a 400.',
    enum: [...TAG_KINDS],
    example: 'technology',
  })
  @Optional()
  @IsIn(TAG_KINDS as unknown as string[])
  kind?: TagKind;
}
