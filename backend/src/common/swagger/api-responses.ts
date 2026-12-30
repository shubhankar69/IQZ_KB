import { ApiResponse } from '@nestjs/swagger';
import { ApiErrorDto } from '../dto/errors.dto';

/**
 * The error responses, written once.
 *
 * Every refusal and every failure this API produces has the same shape:
 * the status, the message, and the short form of the status. The shape
 * comes from the framework's `HttpException` and is passed through
 * unchanged by `AllExceptionsFilter`, so the schema is the same for every
 * route.
 *
 * Writing the decorators here rather than in each controller is what
 * keeps them consistent: a route that documents its 403 in one place and
 * its 404 in another is a route whose documentation cannot be trusted.
 */

/** 400: the request was refused before it reached the handler. */
export function BadRequestResponse(
  description = 'The request was refused. A failed validation answers with one message per failed rule.',
): MethodDecorator {
  return ApiResponse({ status: 400, description, type: ApiErrorDto });
}

/** 401: there is no usable principal on the request. */
export function UnauthorizedResponse(
  description = 'Not signed in. The request carried no bearer token, or the token could not be verified.',
): MethodDecorator {
  return ApiResponse({ status: 401, description, type: ApiErrorDto });
}

/** 403: the principal is known and the route is closed to it. */
export function ForbiddenResponse(
  description = 'The role on the request is not one the route accepts.',
): MethodDecorator {
  return ApiResponse({ status: 403, description, type: ApiErrorDto });
}

/** 404: the thing named does not exist, or the caller may not see it. */
export function NotFoundResponse(
  description = 'The thing named does not exist, or the caller may not see it.',
): MethodDecorator {
  return ApiResponse({ status: 404, description, type: ApiErrorDto });
}

/** 409: the write clashes with something that is already there. */
export function ConflictResponse(
  description = 'The write clashes with something that is already there.',
): MethodDecorator {
  return ApiResponse({ status: 409, description, type: ApiErrorDto });
}

/** 429: the caller has used the route, or the API as a whole, too often. */
export function TooManyRequestsResponse(
  description =
    'The rate limit was reached. The answer carries a `Retry-After` header with the number of seconds to wait.',
): MethodDecorator {
  return ApiResponse({ status: 429, description, type: ApiErrorDto });
}

/** 500: something failed that was not expected. */
export function InternalServerErrorResponse(
  description = 'Something failed that was not expected.',
): MethodDecorator {
  return ApiResponse({ status: 500, description, type: ApiErrorDto });
}
