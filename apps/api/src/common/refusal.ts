import { ForbiddenException } from '@nestjs/common';
import { REFUSAL_REASONS, type RefusalReason } from '@iqz-kb/shared';

/**
 * A refusal the application made itself.
 *
 * The framework's filter writes the errors it does not recognise and
 * swallows the ones an application made on purpose, so a refusal is
 * normally an answer and nothing more. The guard writes its own
 * refusals down, because the place that made the refusal knows why, and
 * so does the session route.
 *
 * A refusal made inside a service is the same kind of answer and used
 * to leave only a status code on the record: a `403` with no reason, on
 * a log line that carried nothing else. This carries the reason with the
 * exception, so the answer can be recorded where the request is.
 *
 * The reason is a code and never a message. A message is a sentence that
 * can carry anything, and the reason is what an alert is written
 * against.
 *
 * The vocabulary of reasons is in the shared package, because the web
 * reads it back out of the body of the refusal and has to know the same
 * words the API writes.
 */
export class RefusalException extends ForbiddenException {
  constructor(
    readonly reason: RefusalReason,
    message: string,
  ) {
    super({
      statusCode: 403,
      error: 'Forbidden',
      reason,
      message,
    });
  }
}

/**
 * The reasons, re-exported for the callers that already import them from
 * here.
 */
export { REFUSAL_REASONS };
