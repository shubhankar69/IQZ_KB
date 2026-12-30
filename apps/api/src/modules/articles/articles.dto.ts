import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Optional } from '../../common/decorators/optional.decorator';
import {
  ARTICLE_MAX_TAGS,
  DATA_CLASSIFICATIONS,
  TAG_SOURCES,
  type DataClassification,
  type TagSource,
} from '@iqz-kb/shared';

/**
 * The article's body, as it arrives over HTTP.
 *
 * These classes are the module's HTTP contract, so they live in their own
 * file rather than inside the controller: the controller reads them, and
 * the service that receives one works with the same type. When the two
 * were separate (a validated class at the edge and a hand-written
 * interface behind it), they described the same shape twice, and the two
 * copies drifted.
 *
 * The `@ApiProperty` decorators say the same thing to the schema
 * generator that the validators say to the validation pipe: the length,
 * the format and the allowed values are written once each, in the place
 * that enforces them.
 */
/**
 * A tag written onto an article.
 *
 * The source says how the tag arrived. It is optional, because a caller
 * that has no source to report (the API's own tests, a script) can send
 * the slug alone, and that means `author`.
 */
class ArticleTagDto {
  @ApiProperty({
    description: "The tag's slug. It is matched against the taxonomy, and a tag that is not in it is created.",
    maxLength: 200,
    example: 'spring-boot',
  })
  @IsString()
  @MaxLength(200)
  slug!: string;

  @ApiPropertyOptional({
    description:
      'How the tag arrived. A tag without a source is treated as one the ' +
      'author typed.',
    enum: [...TAG_SOURCES],
    example: 'author',
  })
  @Optional()
  @IsIn(TAG_SOURCES as unknown as string[])
  source?: TagSource;
}

export class ArticleBodyDto {
  @ApiProperty({
    description: 'What the article is about, in one line.',
    maxLength: 300,
    example: 'Connection pool exhausted under load',
  })
  @IsString()
  @MaxLength(300)
  title!: string;

  @ApiPropertyOptional({
    description: 'The symptom, as the reader would describe it.',
    maxLength: 20_000,
    example: 'HikariPool-1 - Connection is not available, request timed out after 30000ms.',
  })
  @Optional()
  @IsString()
  @MaxLength(20_000)
  symptom?: string;

  @ApiPropertyOptional({
    description:
      'The error, as it was copied out of the log. It is fingerprinted, ' +
      'and the fingerprint is what two articles are compared by.',
    maxLength: 50_000,
    example:
      'java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available',
  })
  @Optional()
  @IsString()
  @MaxLength(50_000)
  errorSignature?: string;

  @ApiPropertyOptional({
    description: 'Why it happened.',
    maxLength: 50_000,
    example: 'The pool was sized for a single instance and the deployment runs three.',
  })
  @Optional()
  @IsString()
  @MaxLength(50_000)
  rootCause?: string;

  @ApiPropertyOptional({
    description: 'The fix, as Markdown.',
    maxLength: 200_000,
    example: 'Raise `maximum-pool-size` to 30 and add a liveness probe on the pool.',
  })
  @Optional()
  @IsString()
  @MaxLength(200_000)
  solutionMd?: string;

  @ApiPropertyOptional({
    description:
      'How sensitive the article is. It decides whether the excerpt is ' +
      'redacted in the lists and whether the body has to be revealed. An ' +
      'article attributed to a client defaults to `client_internal`; one ' +
      'with no client defaults to `general_knowledge`.',
    enum: [...DATA_CLASSIFICATIONS],
    example: 'client_internal',
  })
  @Optional()
  @IsIn(DATA_CLASSIFICATIONS as unknown as string[])
  classification?: DataClassification;

  /**
   * Attribution: which client the issue came from.
   *
   * `null` clears the attribution, which is why the field is nullable
   * rather than merely optional: the editor sends `null` to remove it,
   * and the type has to say so.
   */
  @ApiPropertyOptional({
    description:
      'Which client the issue came from. `null` clears the attribution. ' +
      'Attribution is not access control: every signed-in developer may ' +
      'read every article.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  @IsOptional()
  @IsUUID()
  clientId?: string | null;

  /** Attribution: which project the issue came from. `null` clears it. */
  @ApiPropertyOptional({
    description:
      'Which project the issue came from. `null` clears the attribution. ' +
      'A project belongs to a client, so a project without its client is ' +
      'refused with a 400.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  @IsOptional()
  @IsUUID()
  projectId?: string | null;

  /**
   * The versions the fix was verified against.
   *
   * `null` clears it, on the same terms as the attribution fields: the
   * editor sends `null` to remove it, and the type has to say so. Without
   * that, emptying the field in the editor left the old value in the
   * database.
   *
   * It is comma separated: the form a person types. The API normalises
   * it on the way in, so the list is stored in one shape however it was
   * written.
   */
  @ApiPropertyOptional({
    description:
      'The versions the fix was verified against, comma separated. `null` ' +
      'clears it.',
    nullable: true,
    type: String,
    maxLength: 500,
    example: 'Spring Boot 3.2.x, Postgres 15',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  versionScope?: string | null;

  /**
   * The tags on the article.
   *
   * Each carries how it arrived, because the source is a property of the
   * link rather than of the tag: an auto-extracted error code is a
   * machine's high-confidence claim and a hand-typed one is a person's,
   * and the taxonomy keeps them apart. A flat list of slugs cannot say
   * which is which, and every tag would come out as `author`.
   *
   * A bare slug is still accepted, for a caller that has no source to
   * report: it means `author`.
   *
   * The count is bounded because each tag is a row that has to be written
   * and joined, so an unbounded list is an unbounded cost for one
   * request.
   */
  @ApiPropertyOptional({
    description:
      'The tags on the article. A tag that is not in the taxonomy is ' +
      `created as a free-form tag. At most ${ARTICLE_MAX_TAGS} tags.`,
    type: [ArticleTagDto],
    maxItems: ARTICLE_MAX_TAGS,
    example: [{ slug: 'spring-boot', source: 'author' }],
  })
  @Optional()
  @IsArray()
  @ArrayMaxSize(ARTICLE_MAX_TAGS)
  @ValidateNested({ each: true })
  @Type(() => ArticleTagDto)
  tags?: ArticleTagDto[];

  @ApiPropertyOptional({
    description:
      'The article this one duplicates. `null` clears it. The duplicate ' +
      'check is what usually finds it.',
    nullable: true,
    type: String,
    format: 'uuid',
    example: null,
  })
  @IsOptional()
  @IsUUID()
  duplicateOfId?: string | null;

  /** Recorded against the version snapshot the write creates. */
  @ApiPropertyOptional({
    description:
      'What this change was for. It is shown in the article\'s revision ' +
      'history.',
    maxLength: 500,
    example: 'Corrected the pool size for a three-instance deployment.',
  })
  @Optional()
  @IsString()
  @MaxLength(500)
  editSummary?: string;
}

/**
 * An edit: the same body, with everything optional.
 *
 * `skipNullProperties: false` matters here. By default `PartialType` marks
 * every inherited field `@IsOptional()`, which accepts `null` as well as
 * `undefined` and so undoes the `Optional()` on the body class. With the
 * option set, the fields are marked conditional-on-defined instead: absent
 * is fine, `null` is not: the same rule the body class states.
 */
export class ArticlePatchDto extends PartialType(ArticleBodyDto, {
  skipNullProperties: false,
}) {}

/** The shape the service receives for an edit. */
export type ArticlePatchInput = Partial<ArticleBodyDto>;

/**
 * The question the editor asks while writing: "has this been written up
 * already?"
 */
export class DuplicateCheckDto {
  @ApiProperty({
    description: 'The title being written.',
    maxLength: 300,
    example: 'Connection pool exhausted under load',
  })
  @IsString()
  @MaxLength(300)
  title!: string;

  @ApiPropertyOptional({
    description:
      'The error signature being written. It is fingerprinted, and an ' +
      'exact fingerprint match is the strongest signal there is.',
    maxLength: 50_000,
    example:
      'java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available',
  })
  @Optional()
  @IsString()
  @MaxLength(50_000)
  errorSignature?: string;
}
