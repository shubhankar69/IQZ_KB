import {
  BadRequestException,
  Injectable,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';

/**
 * A query parameter that arrived more than once.
 *
 * Express's query parser turns a repeated parameter into an array:
 * `?tags=a&tags=b` arrives as `['a', 'b']` and not as a string. Every
 * handler in this API declares its query parameters as strings, so the
 * array reaches code that calls `.trim()` or `.split()` on it, and the
 * TypeError that follows is a 500 for a URL the caller wrote by accident.
 *
 * The request is refused here instead, at the edge, where the caller is
 * still present to be told what was wrong. No route in this API accepts a
 * repeated parameter, so there is nothing to choose between: one value
 * per name, and a name that appears twice is a mistake.
 *
 * The pipe is global because this is a property of the transport rather
 * than of any one route, and a route added later is covered without
 * anyone having to remember that this is a thing that can happen.
 */
@Injectable()
export class SingleQueryParamPipe implements PipeTransform<unknown, unknown> {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    // Only the query string has this shape. A path parameter or a body
    // is a different thing and is left exactly as it was.
    if (metadata.type !== 'query') return value;

    if (value === undefined || typeof value === 'string') return value;

    /**
     * `@Query()` without a name asks for the whole query object. Every
     * value in it has to be a single value for the same reason, so it is
     * checked here rather than assumed.
     */
    if (metadata.data === undefined) {
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (entry !== undefined && typeof entry !== 'string') {
          throw new BadRequestException(
            `"${key}" was given more than once. Send it once.`,
          );
        }
      }
      return value;
    }

    throw new BadRequestException(
      `"${metadata.data}" was given more than once. Send it once.`,
    );
  }
}
