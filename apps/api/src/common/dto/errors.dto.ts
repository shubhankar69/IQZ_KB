import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { REFUSAL_REASONS } from '@iqz-kb/shared';

/**
 * The error bodies.
 *
 * Every error this API returns is produced by the framework's
 * `HttpException` and passed through `AllExceptionsFilter`, which writes
 * the exception's own response object and changes nothing else. So the
 * bodies here are the framework's bodies, and they are not one shape:
 * they differ by which exception was raised.
 *
 * The rule the framework follows:
 *
 *   - an exception raised with a string answers with that string as
 *     `message`, and with the exception's short form as `error`
 *   - an exception raised with an array answers with the array as
 *     `message`
 *   - an exception raised with no argument answers with the short form
 *     as `message` and with no `error`
 *
 * The rate-limit refusal and the internal error are the two that arrive
 * without an `error`: the first is a plain `HttpException` carrying a
 * string, and the second is not an `HttpException` at all, so the filter
 * writes its own body.
 */

/**
 * The body of an error.
 *
 * The general case: the status, the message, and the short form of the
 * status. The `error` is absent on the two errors that are not raised
 * through one of the framework's named exceptions.
 */
export class ApiErrorDto {
  @ApiProperty({
    description: 'The HTTP status the request was answered with.',
    example: 404,
  })
  statusCode!: number;

  @ApiProperty({
    description:
      'What went wrong. A single message for most errors; an array of ' +
      'messages, one per failed rule, when a request failed validation.',
    oneOf: [
      { type: 'string' },
      { type: 'array', items: { type: 'string' } },
    ],
    example: 'Article not found',
  })
  message!: string | string[];

  @ApiPropertyOptional({
    description: "The short form of the status, e.g. 'Not Found'.",
    example: 'Not Found',
  })
  error?: string;

  @ApiPropertyOptional({
    description:
      'Why the request was refused, when the refusal was made by the ' +
      'application rather than by the framework. A code from a closed ' +
      'vocabulary, so a console can filter by it rather than reading the ' +
      'message.',
    example: 'not_the_author_or_editor',
    enum: [...REFUSAL_REASONS],
  })
  reason?: string;
}

/**
 * The body of an acknowledgement.
 *
 * The routes that record something rather than return something answer
 * with this: a view, a bookmark, a click. The work happens and the
 * answer says that it did.
 */
export class OkDto {
  @ApiProperty({
    description: 'Always true. The operation completed.',
    example: true,
  })
  ok!: boolean;
}
