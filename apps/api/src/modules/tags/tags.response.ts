import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TAG_KINDS, type DetectedTag } from '@iqz-kb/shared';

/**
 * A tag the detector proposes.
 *
 * The detector reads a block of text, finds the things in it that look
 * like tags, and resolves each of them against the taxonomy. What comes
 * back is a proposal: the author accepts it or does not.
 */
export class DetectedTagDto implements DetectedTag {
  @ApiProperty({
    description: 'The slug the tag would have.',
    example: 'spring-boot',
  })
  slug!: string;

  @ApiProperty({
    description: 'The name the tag would show.',
    example: 'Spring Boot',
  })
  displayName!: string;

  @ApiProperty({
    description: 'The kind of thing the tag classifies.',
    enum: [...TAG_KINDS],
    example: 'technology',
  })
  kind!: DetectedTag['kind'];

  @ApiProperty({
    description:
      'How sure the detector is, from 0 to 1. A database error code is ' +
      'the surest thing it finds and a bare technology name the least.',
    example: 0.9,
  })
  confidence!: number;

  @ApiProperty({
    description:
      'Where the proposal came from. `auto_extracted` is something the ' +
      'detector read out of the text; `suggested` is something it worked ' +
      'out from the text.',
    enum: ['auto_extracted', 'suggested'],
    example: 'auto_extracted',
  })
  source!: DetectedTag['source'];

  @ApiPropertyOptional({
    description:
      'The id of the tag that already covers this, when there is one. ' +
      'Set when the slug is already in the taxonomy.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  existingTagId?: string;

  @ApiPropertyOptional({
    description:
      'The slug of a canonical tag this one closely resembles, when there ' +
      'is one. The canonical tag is the better answer, and the author is ' +
      'shown it instead.',
    type: String,
    example: 'spring-boot',
  })
  nearDuplicateOf?: string;

  @ApiPropertyOptional({
    description:
      'The id of the canonical tag this one closely resembles, when there ' +
      'is one.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  nearDuplicateId?: string;
}
