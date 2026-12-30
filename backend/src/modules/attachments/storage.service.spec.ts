import { describe, expect, it, vi } from 'vitest';
import { StorageService } from './storage.service';
import { ObjectStorageUnavailableError } from './object-storage';
import type { AppConfig } from '../../config/configuration';

/**
 * Telling a missing object from an unreachable bucket.
 *
 * `verifyObject` used to catch every error and report "not there". A
 * bucket that was down, a credential that had expired and a network
 * that had failed all answered the same way, so the caller marked the
 * attachment failed and told the user their upload had failed. The
 * retry failed the same way, and the API kept blaming the caller.
 *
 * A missing object is an answer. An unreachable bucket is a failure, and
 * the answer to whether the upload landed is unknown.
 */
function build(head: () => Promise<unknown>) {
  const config = {
    storage: {
      bucket: 'iqz-kb-attachments',
      signedUrlTtlSeconds: 300,
      region: 'us-east-1',
      endpoint: 'http://localhost:9000',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      forcePathStyle: true,
    },
  } as unknown as AppConfig;

  const service = new StorageService(config);

  // The client is built in the constructor, so it is replaced here with
  // one that answers the way the test needs it to.
  (service as unknown as { client: { send: unknown } }).client = {
    send: head,
  };

  return service;
}

/** The error the SDK raises for a key that is not in the bucket. */
function notFound(): Error {
  const error = new Error('Not Found');

  Object.assign(error, { name: 'NotFound', $metadata: { httpStatusCode: 404 } });

  return error;
}

/** The error the SDK raises when the credentials are refused. */
function accessDenied(): Error {
  const error = new Error('Access Denied');

  Object.assign(error, { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } });

  return error;
}

describe('verifying that an uploaded object landed', () => {
  it('reports a missing object as missing', async () => {
    const service = build(async () => {
      throw notFound();
    });

    await expect(service.verifyObject('a-key')).resolves.toEqual({ exists: false });
  });

  it('reports the size of an object that is there', async () => {
    const service = build(async () => ({ ContentLength: 1024 }));

    const result = await service.verifyObject('a-key', 1024);

    expect(result).toEqual({
      exists: true,
      size: 1024,
      sizeMismatch: false,
      tooLarge: false,
    });
  });

  it('raises a bucket that could not be reached rather than reporting a missing object', async () => {
    const service = build(async () => {
      throw accessDenied();
    });

    await expect(service.verifyObject('a-key')).rejects.toBeInstanceOf(
      ObjectStorageUnavailableError,
    );
  });

  it('raises a network failure rather than reporting a missing object', async () => {
    const service = build(async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:9000');
    });

    await expect(service.verifyObject('a-key')).rejects.toBeInstanceOf(
      ObjectStorageUnavailableError,
    );
  });

  it('keeps the reason, so a deployment can tell the failures apart', async () => {
    const service = build(async () => {
      throw accessDenied();
    });

    const error = await service.verifyObject('a-key').catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(ObjectStorageUnavailableError);
    expect((error as ObjectStorageUnavailableError).cause).toBeInstanceOf(Error);
  });
});
