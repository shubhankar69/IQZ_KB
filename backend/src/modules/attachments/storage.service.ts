import { Inject, Injectable } from '@nestjs/common';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/configuration';
import { ObjectStorageUnavailableError, type ObjectStorage } from './object-storage';

/**
 * Whether the error says the object is not there.
 *
 * A `HEAD` on a key that is not in the bucket is answered with a 404, and
 * the SDK turns that into a `NotFound` (or a `NoSuchKey`, depending on the
 * service behind the S3 API). Everything else is a failure of the request
 * rather than an answer about the object: an expired credential, a
 * refused connection, a 500 from the service, a timeout.
 */
function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;

  const candidate = error as {
    name?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };

  if (candidate.name === 'NotFound' || candidate.name === 'NoSuchKey') return true;

  return candidate.$metadata?.httpStatusCode === 404;
}

/**
 * Object storage, over S3.
 *
 * One implementation serves both environments: MinIO locally, and GCS in
 * production through its S3-compatible XML API. Files never transit the
 * API: the browser uploads and downloads directly using signed URLs.
 */
@Injectable()
export class StorageService implements ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly ttl: number;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.bucket = config.storage.bucket;
    this.ttl = config.storage.signedUrlTtlSeconds;

    this.client = new S3Client({
      region: config.storage.region,
      endpoint: config.storage.endpoint,
      forcePathStyle: config.storage.forcePathStyle,
      credentials: {
        accessKeyId: config.storage.accessKeyId,
        secretAccessKey: config.storage.secretAccessKey,
      },
    });
  }

  async createUploadUrl(
    key: string,
    contentType: string,
  ): Promise<{ url: string; headers: Record<string, string> }> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });

    const url = await getSignedUrl(this.client, command, { expiresIn: this.ttl });

    return {
      url,
      headers: { 'Content-Type': contentType },
    };
  }

  async createDownloadUrl(key: string, filename?: string): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ...(filename ? { ResponseContentDisposition: `attachment; filename="${filename}"` } : {}),
    });

    return getSignedUrl(this.client, command, { expiresIn: this.ttl });
  }

  /**
   * Check that an uploaded object exists and is within its limits.
   *
   * The size check is the point of this method, and it used to do
   * nothing: it computed the comparison and then returned the same value
   * either way, so a mismatch was indistinguishable from a match. The
   * caller had no way to tell that an object was three times the size it
   * claimed to be.
   *
   * Both the declared size and the ceiling are checked. The declared size
   * is what the caller said it would upload; the ceiling is what the
   * configuration allows. Either one being wrong means the object is not
   * the one that was asked for.
   *
   * A missing object and an unreachable bucket are told apart. The
   * object is not there is an answer and the method says so. The bucket
   * could not be reached is a failure, and the answer to whether the
   * upload landed is unknown, so it is raised rather than reported as a
   * missing object.
   */
  async verifyObject(
    key: string,
    expectedSize?: number,
    maxBytes?: number,
  ): Promise<{ exists: boolean; size?: number; sizeMismatch?: boolean; tooLarge?: boolean }> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );

      const size = head.ContentLength;

      const sizeMismatch =
        expectedSize !== undefined && size !== undefined && size !== expectedSize;
      const tooLarge = maxBytes !== undefined && size !== undefined && size > maxBytes;

      return { exists: true, size, sizeMismatch, tooLarge };
    } catch (error) {
      if (isNotFound(error)) {
        return { exists: false };
      }

      throw new ObjectStorageUnavailableError(error);
    }
  }

  /**
   * Remove an object.
   *
   * A missing object is not a failure and needs no handling here: the
   * delete is idempotent, and the bucket answers a delete of an object
   * that is not there with a success, because the object is gone either
   * way.
   *
   * Anything else is a failure, and the object may still be in the
   * bucket, so it is raised rather than swallowed. The caller decides
   * what to do about it, and the caller is the only one that knows
   * whether the row is going away regardless.
   */
  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  buildKey(clientId: string | null, articleId: string, filename: string): string {
    const clientSegment = clientId ?? 'general';
    const safeName = filename
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/_{2,}/g, '_')
      .slice(0, 120);

    const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return `clients/${clientSegment}/articles/${articleId}/${unique}-${safeName}`;
  }
}
