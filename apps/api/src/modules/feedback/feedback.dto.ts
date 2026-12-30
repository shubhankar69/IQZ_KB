import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsString, IsUUID, MaxLength } from 'class-validator';
import { Optional } from '../../common/decorators/optional.decorator';
import { VERIFICATION_OUTCOMES, type VerificationOutcome } from '@iqz-kb/shared';

/**
 * Feedback's HTTP contract.
 */

/** Did the fix work? */
export class VerifyDto {
  @ApiProperty({
    description:
      'What happened when the reader tried the fix. `worked` needs no ' +
      'explanation; the other two do, and a request that arrives without ' +
      'a note is refused with a 400.',
    enum: [...VERIFICATION_OUTCOMES],
    example: 'worked',
  })
  @IsIn(VERIFICATION_OUTCOMES as unknown as string[])
  outcome!: VerificationOutcome;

  @ApiPropertyOptional({
    description:
      'Why the fix did not work, in the reader\'s words. It is required ' +
      'with `did_not_work` and `different_cause`, and it is the only part ' +
      'of the record that says why.',
    maxLength: 2000,
    example: 'The pool size is overridden by the deployment chart.',
  })
  @Optional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/** A note on an article. */
export class CommentDto {
  @ApiProperty({
    description: 'The comment, as Markdown.',
    maxLength: 20_000,
    example: 'Worked for us on 3.2.1, after raising the pool size.',
  })
  @IsString()
  @MaxLength(20_000)
  bodyMd!: string;

  /** The comment this one answers, if it is a reply. */
  @ApiPropertyOptional({
    description:
      'The comment this one answers. It has to be a comment on the same ' +
      'article, or the request is refused with a 400.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @Optional()
  @IsUUID()
  parentId?: string;
}
