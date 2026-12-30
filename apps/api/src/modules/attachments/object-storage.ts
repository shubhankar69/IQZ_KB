/**
 * Object storage.
 *
 * The interface, not the implementation. Everything that needs to put a
 * file somewhere or take one out depends on this and nothing else, so the
 * S3 client is a detail of one class rather than a detail of the whole
 * application.
 *
 * One implementation serves both environments today: MinIO locally, and
 * GCS in production through its S3-compatible XML API, and a second one
 * (or a test double) can be added without touching a caller.
 */

/**
 * The storage could not be reached.
 *
 * This is deliberately a different thing from "the object is not there".
 *
 * A missing object is an answer: the caller asked whether it landed and
 * it did not. An unreachable bucket is a failure, and the answer to "did
 * my upload land" is unknown. The adapter used to catch every error and
 * report "not there", so an outage in the bucket answered a caller's
 * question wrongly, marked the attachment failed, and told the caller
 * their upload had failed.
 *
 * The error carries the reason so that a deployment can tell a missing
 * object from a missing bucket, and the caller turns it into a 503 rather
 * than a 400.
 */
export class ObjectStorageUnavailableError extends Error {
  constructor(readonly cause?: unknown) {
    super('The object storage could not be reached.');
    this.name = 'ObjectStorageUnavailableError';
  }
}

export interface ObjectStorage {
  /**
   * A presigned URL the browser can PUT to directly.
   */
  createUploadUrl(key: string, contentType: string): Promise<{ url: string; headers: Record<string, string> }>;

  /**
   * A presigned URL the browser can GET. Short-lived, and only issued
   * after an authorization check.
   */
  createDownloadUrl(key: string, filename?: string): Promise<string>;

  /**
   * Verify that an uploaded object exists and is within its limits.
   *
   * `expectedSize` is what the caller declared it would upload;
   * `maxBytes` is the ceiling the configuration allows. Either being
   * wrong means the object is not the one that was asked for, and both
   * are reported so the caller can say which.
   */
  verifyObject(
    key: string,
    expectedSize?: number,
    maxBytes?: number,
  ): Promise<{
    exists: boolean;
    size?: number;
    sizeMismatch?: boolean;
    tooLarge?: boolean;
  }>;

  /**
   * Remove an object.
   *
   * A missing object is not a failure: the delete is idempotent and the
   * bucket says so with a success. Anything else is a failure, and the
   * object may still be there, so the failure is raised rather than
   * swallowed: the caller has to say that the object was left behind.
   */
  deleteObject(key: string): Promise<void>;

  /**
   * Build a storage key.
   *
   * The client id is part of the key, so tenant separation is enforced by
   * the bucket prefix rather than by application logic alone.
   */
  buildKey(clientId: string | null, articleId: string, filename: string): string;
}

/** The injection token for the object storage implementation. */
export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');
