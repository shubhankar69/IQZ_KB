import { describe, expect, it, vi } from 'vitest';
import { AttachmentsService } from './attachments.service';
import type { AttachmentRepository } from './attachment.repository';
import type { ArticleRepository } from '../articles/article.repository';
import type { AuditService } from '../../db/audit.service';
import type { ObjectStorage } from './object-storage';
import type { PinoLogger } from 'nestjs-pino';
import type { AppConfig } from '../../config/configuration';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { RefusalException } from '../../common/refusal';

/**
 * Removing an attachment.
 *
 * A delete of stored data is a privileged action, and it was the one
 * privileged action that left no record at all: the file went, the row
 * went, and the audit log had nothing to say about it.
 *
 * The other half is the file that did not go. A delete that failed in the
 * bucket is indistinguishable from one that succeeded unless something
 * says so.
 */

const user = { id: 'user-1', role: 'developer' } as unknown as AuthenticatedUser;

/**
 * An attachment row, as the repository hands it over.
 */
function attachmentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'attachment-1',
    article_id: 'article-1',
    created_by: 'user-1',
    storage_key: 'client/1/article/1/file.txt',
    filename: 'file.txt',
    mime_type: 'text/plain',
    size_bytes: 120,
    classification: 'client_internal',
    scan_status: 'clean',
    status: 'ready',
    created_at: new Date(),
    ...overrides,
  } as unknown as Awaited<ReturnType<AttachmentRepository['findById']>>;
}

/**
 * A service with the storage, the repositories and the audit log
 * replaced.
 */
function build(options: { row?: ReturnType<typeof attachmentRow> | undefined } = {}) {
  const row = options.row === undefined ? attachmentRow() : options.row;

  const storage = {
    deleteObject: vi.fn(async () => {}),
    createDownloadUrl: vi.fn(async () => 'https://storage.test/file'),
    createUploadUrl: vi.fn(async () => ({ url: 'https://storage.test/put', headers: {} })),
    verifyObject: vi.fn(async () => ({ exists: true })),
    buildKey: vi.fn(() => 'key'),
  } as unknown as ObjectStorage;

  const attachments = {
    findById: vi.fn(async () => row),
    remove: vi.fn(async () => {}),
    removeAllForArticle: vi.fn(async () => {}),
    recordExtractedText: vi.fn(async () => {}),
    listForArticle: vi.fn(async () => []),
  } as unknown as AttachmentRepository;

  const articles = {
    findById: vi.fn(async () => ({ id: 'article-1', classification: 'internal' })),
  } as unknown as ArticleRepository;

  const audit = {
    record: vi.fn(async () => {}),
    recordSafely: vi.fn(async () => true),
  } as unknown as AuditService;

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
  } as unknown as PinoLogger;

  const service = new AttachmentsService(
    storage,
    articles,
    attachments,
    audit,
    logger,
    { attachments: { maxBytes: 1000 } } as unknown as AppConfig,
  );

  return { service, storage, attachments, audit, logger };
}

describe('removing an attachment', () => {
  it('removes the file and the row', async () => {
    const { service, storage, attachments } = build();

    await service.remove(user, 'attachment-1');

    expect(storage.deleteObject).toHaveBeenCalledWith('client/1/article/1/file.txt');
    expect(attachments.remove).toHaveBeenCalledWith(user, 'attachment-1');
  });

  it('records the delete, because a delete of stored data is a privileged action', async () => {
    const { service, audit } = build();

    await service.remove(user, 'attachment-1');

    expect(audit.recordSafely).toHaveBeenCalledTimes(1);
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBe('attachment.delete');
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('user-1');
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][3]).toBe('attachment-1');
  });

  /**
   * The filename is the caller's own text and is never scanned, so the
   * row does not carry it.
   */
  it('does not put the filename in the row', async () => {
    const { service, audit } = build();

    await service.remove(user, 'attachment-1');

    const meta = (audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][4] as Record<
      string,
      unknown
    >;

    expect(meta).not.toHaveProperty('filename');
    expect(meta).toMatchObject({ classification: 'client_internal', size_bytes: 120 });
  });

  /**
   * A file that cannot be removed is left behind, and that is worth
   * saying: the row is going away either way, and an orphaned object is
   * recoverable, but only if somebody knows about it.
   */
  it('writes the file down when it cannot be removed', async () => {
    const { service, storage, logger, attachments } = build();
    (storage.deleteObject as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('the bucket is unavailable'),
    );

    await service.remove(user, 'attachment-1');

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect((logger.error as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({
      event: 'attachment.object_not_removed',
      attachment_id: 'attachment-1',
    });
    expect(attachments.remove).toHaveBeenCalled();
  });

  it('does not write the failure down when the file went', async () => {
    const { service, logger } = build();

    await service.remove(user, 'attachment-1');

    expect(logger.error).not.toHaveBeenCalled();
  });
});

/**
 * Who may change a file.
 *
 * A file belongs to whoever uploaded it. The article it hangs off is not
 * the same thing: the article read policy admits any published article to
 * any signed-in user, so the article being visible says nothing about
 * who may write the attachment on it. Without this check a user with no
 * grant on a client could overwrite another user's extracted text and
 * delete their file.
 */
describe('changing somebody else’s attachment', () => {
  const stranger = { id: 'user-2', role: 'developer' } as unknown as AuthenticatedUser;

  it('refuses to delete a file somebody else uploaded', async () => {
    const { service, storage, attachments } = build();

    await expect(service.remove(stranger, 'attachment-1')).rejects.toBeInstanceOf(
      RefusalException,
    );

    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(attachments.remove).not.toHaveBeenCalled();
  });

  it('refuses to overwrite the extracted text of a file somebody else uploaded', async () => {
    const { service, attachments } = build();

    await expect(
      service.setExtractedText(stranger, 'attachment-1', 'replacement'),
    ).rejects.toBeInstanceOf(RefusalException);

    expect(attachments.recordExtractedText).not.toHaveBeenCalled();
  });

  it('lets an administrator delete a file somebody else uploaded', async () => {
    const administrator = { id: 'user-3', role: 'admin' } as unknown as AuthenticatedUser;
    const { service, attachments } = build();

    await service.remove(administrator, 'attachment-1');

    expect(attachments.remove).toHaveBeenCalledWith(administrator, 'attachment-1');
  });
});
