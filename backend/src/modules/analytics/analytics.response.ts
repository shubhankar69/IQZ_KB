import { ApiProperty } from '@nestjs/swagger';

/**
 * One of the signed-in user's own recent searches.
 *
 * The list is there so that a reader can pick up where they left off.
 * It is the caller's own searches and nobody else's: the policy admits
 * an administrator to every row, but this list is not that list.
 */
export class MySearchEntryDto {
  @ApiProperty({ description: 'The id of the search.', format: 'uuid', example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c' })
  id!: string;

  @ApiProperty({
    description: 'What was typed, as it was typed.',
    example: 'Connection pool exhausted',
  })
  rawQuery!: string;

  @ApiProperty({
    description:
      'The query as it was understood: lowercased, trimmed and stripped of ' +
      'the words that carry no meaning.',
    example: 'connection pool exhausted',
  })
  normalizedQuery!: string;

  @ApiProperty({
    description:
      'How the query was read: as text, as a stack trace, or as an error ' +
      'code.',
    enum: ['text', 'stack_trace', 'error_code'],
    example: 'stack_trace',
  })
  kind!: 'text' | 'stack_trace' | 'error_code';

  @ApiProperty({ description: 'How many articles the search returned.', example: 3 })
  resultCount!: number;

  @ApiProperty({ description: 'When the search was made.', format: 'date-time', example: '2026-01-15T10:30:00.000Z' })
  createdAt!: string;
}
