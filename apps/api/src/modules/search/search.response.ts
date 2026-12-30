import { ApiProperty } from '@nestjs/swagger';
import { VERIFICATION_OUTCOMES, type SearchResponse } from '@iqz-kb/shared';
import { ArticleSummaryDto } from '../../common/dto/domain.dto';

/**
 * The search's answer.
 *
 * The results carry a highlighted excerpt and the reader's own verdict
 * on the fix, because a result list is where a verdict is given: the
 * reader is looking at a fix they have already tried.
 */

/**
 * One piece of a highlighted excerpt.
 *
 * The excerpt is sent as pieces rather than as one string with markup in
 * it. A string with markup in it has to be parsed by whoever renders it,
 * and a renderer that parses markup it was handed is a renderer that can
 * be handed a script.
 */
class ExcerptSegmentDto {
  @ApiProperty({
    description: 'The text of this piece, exactly as it is to be shown.',
    example: 'Connection is not available',
  })
  text!: string;

  @ApiProperty({
    description: 'Whether this piece is one of the words that matched the query.',
    example: true,
  })
  matched!: boolean;
}

/**
 * A search result.
 *
 * A summary, plus the two things that make a result list a result list:
 * the highlighted excerpt and what the reader said about the fix.
 */
class SearchResultDto extends ArticleSummaryDto {
  @ApiProperty({
    description:
      'The highlighted excerpt of the matched fragment, as pieces. Null ' +
      'when the classification masks the excerpt.',
    type: [ExcerptSegmentDto],
    nullable: true,
    example: [
      { text: 'HikariPool-1 - ', matched: false },
      { text: 'Connection is not available', matched: true },
    ],
  })
  headline!: ExcerptSegmentDto[] | null;

  @ApiProperty({
    description:
      "What the reader said about the fix. Null when they have not " +
      'verified it themselves.',
    nullable: true,
    enum: [...VERIFICATION_OUTCOMES],
    example: 'worked',
  })
  myOutcome!: 'worked' | 'did_not_work' | 'different_cause' | null;
}

/**
 * The counts that let the reader narrow the results.
 */
class SearchFacetsDto {
  @ApiProperty({
    description: 'The tags the results carry.',
    type: 'object',
    properties: {
      slug: { type: 'string', example: 'spring-boot' },
      displayName: { type: 'string', example: 'Spring Boot' },
      count: { type: 'number', example: 12 },
    },
    example: [{ slug: 'spring-boot', displayName: 'Spring Boot', count: 12 }],
  })
  tags!: Array<{ slug: string; displayName: string; count: number }>;

  @ApiProperty({
    description: 'The clients the results are attributed to.',
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid', example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c' },
      name: { type: 'string', example: 'Northwind' },
      count: { type: 'number', example: 8 },
    },
    example: [{ id: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', name: 'Northwind', count: 8 }],
  })
  clients!: Array<{ id: string; name: string; count: number }>;

  @ApiProperty({
    description: 'The projects the results are attributed to.',
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid', example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c' },
      name: { type: 'string', example: 'Checkout service' },
      count: { type: 'number', example: 5 },
    },
    example: [{ id: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c', name: 'Checkout service', count: 5 }],
  })
  projects!: Array<{ id: string; name: string; count: number }>;
}

/**
 * The result of a search.
 */
export class SearchResponseDto implements SearchResponse {
  @ApiProperty({
    description: 'The query as it was understood.',
    example: 'connection pool exhausted',
  })
  query!: string;

  @ApiProperty({
    description:
      'How the query was read: as text, as a stack trace, or as an error ' +
      'code.',
    enum: ['text', 'stack_trace', 'error_code'],
    example: 'stack_trace',
  })
  kind!: SearchResponse['kind'];

  @ApiProperty({
    description:
      'The exception class the classifier pulled out of the query, when it ' +
      'found one.',
    nullable: true,
    type: String,
    example: 'java.sql.SQLTransientConnectionException',
  })
  detectedException!: string | null;

  @ApiProperty({ description: 'The results.', type: [SearchResultDto] })
  results!: SearchResponse['results'];

  @ApiProperty({
    description: 'How many articles matched in total, not only on this page.',
    example: 17,
  })
  total!: number;

  @ApiProperty({ description: 'The counts that let the reader narrow the results.', type: SearchFacetsDto })
  facets!: SearchResponse['facets'];

  @ApiProperty({
    description: 'How long the search took, in milliseconds.',
    example: 42,
  })
  tookMs!: number;
}
