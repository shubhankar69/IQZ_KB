import { ApiProperty } from '@nestjs/swagger';

/**
 * The observability answers.
 */

/**
 * The answer from the liveness check.
 *
 * The liveness route says one thing: the process is running. It touches
 * nothing, because a liveness check that depends on the database takes
 * the whole fleet down when the database has a bad minute.
 */
export class HealthStatusDto {
  @ApiProperty({
    description:
      'The state of the process. The readiness route says `degraded` when ' +
      'the database cannot be reached.',
    type: String,
    enum: ['ok', 'degraded'],
    example: 'ok',
  })
  status!: string;
}
