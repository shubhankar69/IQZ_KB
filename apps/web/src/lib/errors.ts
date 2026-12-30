import axios from 'axios';
import { REFUSAL_REASONS, type RefusalReason } from '@iqz-kb/shared';

/**
 * The reason a refusal was made, when the API said one.
 *
 * A refusal the application made carries a code from a closed vocabulary
 * (`role_not_permitted`, `not_the_author_or_editor`, and so on) beside its
 * message. The message is a sentence, so anything that wants to tell two
 * refusals apart has to read English; the reason is the machine-readable
 * half, and it is what a console filters by.
 *
 * The vocabulary is the shared one, because the API writes the reason
 * into the body of the refusal: a reason this list does not know is a
 * reason the page cannot explain to the reader who was refused.
 */
export type { RefusalReason };

/**
 * The reason on an error, if the error carries one.
 */
export function errorReason(error: unknown): RefusalReason | undefined {
  if (!axios.isAxiosError(error)) return undefined;

  const body = error.response?.data as { reason?: string } | undefined;
  if (!body?.reason) return undefined;

  return (REFUSAL_REASONS as readonly string[]).includes(body.reason)
    ? (body.reason as RefusalReason)
    : undefined;
}

/**
 * Whether the API answered "there is no such thing".
 *
 * A 404 is what a share link that has been revoked answers with, and
 * what an article that has been deleted answers with. The page has to
 * tell those apart, because "this link no longer works" and "this
 * article is gone" are different things to say to a reader.
 */
export function isNotFound(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 404;
}

/**
 * Turning an error into something a person can read.
 *
 * The API sends its messages as `{ message: string | string[] }`, and
 * axios adds a layer of its own on top: a timeout, a network failure, a
 * response with no body. This function is the one place that knows how to
 * turn any of those into a sentence.
 */
export function errorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const body = error.response?.data as { message?: string | string[] } | undefined;

    if (Array.isArray(body?.message)) return body.message.join('. ');
    if (typeof body?.message === 'string') return body.message;

    if (error.code === 'ECONNABORTED') return 'The request timed out.';
    if (!error.response) return 'Could not reach the server.';
  }

  return error instanceof Error ? error.message : 'Something went wrong.';
}
