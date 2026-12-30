import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  masksBody,
  roleAtLeast,
  stricterClassification,
  type Attachment,
} from '@iqz-kb/shared';
import { AuditService } from '../../db/audit.service';
import { PinoLogger } from 'nestjs-pino';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { RefusalException } from '../../common/refusal';
import { describeError } from '../../common/logging/sanitize';
import { ArticleRepository } from '../articles/article.repository';
import { AttachmentRepository } from './attachment.repository';
import { OBJECT_STORAGE, ObjectStorageUnavailableError, type ObjectStorage } from './object-storage';
import { scanForSecrets } from '../../common/secret-scanner';
import type { UploadIntentDto } from './attachments.dto';
import { APP_CONFIG } from '../../config/config.module';
import type { AppConfig } from '../../config/configuration';

/** Types allowed through. Anything else is rejected at the intent stage. */
const ALLOWED_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/x-diff',
  'text/x-patch',
  'application/x-patch',
  'application/json',
  'application/xml',
  'text/xml',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/zip',
]);

@Injectable()
export class AttachmentsService {
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    private readonly articles: ArticleRepository,
    private readonly attachments: AttachmentRepository,
    private readonly audit: AuditService,
    private readonly logger: PinoLogger,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Step one of the upload: validate the request and hand back a presigned
   * URL. The file bytes never touch the API.
   */
  async createUploadIntent(
    user: AuthenticatedUser,
    input: UploadIntentDto,
  ): Promise<{ attachmentId: string; uploadUrl: string; headers: Record<string, string> }> {
    const article = await this.requireArticle(user, input.articleId);

    if (!ALLOWED_MIME_TYPES.has(input.mimeType)) {
      throw new BadRequestException(
        `File type '${input.mimeType}' is not allowed. Allowed types: ${[...ALLOWED_MIME_TYPES].join(', ')}.`,
      );
    }

    if (input.sizeBytes <= 0) {
      throw new BadRequestException('File is empty.');
    }

    if (input.sizeBytes > this.config.attachments.maxBytes) {
      throw new BadRequestException(
        `File is larger than the ${Math.round(this.config.attachments.maxBytes / 1024 / 1024)} MB limit.`,
      );
    }

    const existing = await this.attachments.listForArticle(user, input.articleId);

    if (existing.length >= this.config.attachments.maxFilesPerArticle) {
      throw new BadRequestException(
        `An article may have at most ${this.config.attachments.maxFilesPerArticle} attachments.`,
      );
    }

    const storageKey = this.storage.buildKey(article.client_id, input.articleId, input.filename);

    const created = await this.attachments.create(user, {
      article_id: input.articleId,
      filename: input.filename,
      mime_type: input.mimeType,
      size_bytes: input.sizeBytes,
      storage_key: storageKey,
      classification: article.classification,
    });

    const attachmentId = created.id;
    const { url, headers } = await this.storage.createUploadUrl(storageKey, input.mimeType);

    return { attachmentId, uploadUrl: url, headers };
  }

  /**
   * Step two: the browser reports the upload finished. We verify the object
   * landed and is the size it was supposed to be.
   */
  async completeUpload(
    user: AuthenticatedUser,
    attachmentId: string,
  ): Promise<{ id: string; status: string; scanStatus: string; findings: number }> {
    const attachment = await this.requireAttachment(user, attachmentId);

    /**
     * The object is looked for in the bucket.
     *
     * A bucket that cannot be reached is not the same as an object that
     * is not there. The first is a failure of this service and the answer
     * to whether the upload landed is unknown; the second is an answer.
     * The storage says which of the two it was, and the two are answered
     * differently: the first is a 503 and leaves the attachment as it
     * is, because nothing is known about the upload, and the second is a
     * 400 and marks the attachment failed.
     */
    let head: Awaited<ReturnType<ObjectStorage['verifyObject']>>;

    try {
      head = await this.storage.verifyObject(
        attachment.storage_key,
        Number(attachment.size_bytes),
        this.config.attachments.maxBytes,
      );
    } catch (error) {
      if (error instanceof ObjectStorageUnavailableError) {
        this.logger.error({
          event: 'attachment.storage_unavailable',
          outcome: 'error',
          attachment_id: attachmentId,
          ...describeError(error),
        });

        throw new ServiceUnavailableException(
          'The attachment store could not be reached, so the upload cannot be confirmed yet. ' +
            'Try again in a moment.',
        );
      }

      throw error;
    }

    if (!head.exists) {
      await this.markFailed(user, attachmentId);

      throw new BadRequestException(
        'The uploaded object was not found in storage. The upload may have failed.',
      );
    }

    /**
     * The size has to be checked, not assumed.
     *
     * The cap is checked against the size the caller *declared* at the
     * upload-intent stage, which is only a claim: the bytes went straight
     * to the bucket, so the object in storage is whatever was actually put
     * there. A client that declared one byte and uploaded a gigabyte would
     * otherwise pass, and the attachment would sit in the bucket at a
     * gigabyte.
     */
    if (head.sizeMismatch || head.tooLarge) {
      await this.markFailed(user, attachmentId);

      if (head.tooLarge) {
        throw new BadRequestException(
          `The uploaded file is larger than the ${Math.round(
            this.config.attachments.maxBytes / 1024 / 1024,
          )} MB limit.`,
        );
      }

      throw new BadRequestException(
        'The uploaded file is not the size that was declared. The upload may have been interrupted.',
      );
    }

    /**
     * The scan status reflects what has actually been looked at.
     *
     * The text of a textual file arrives separately, through
     * `POST /:id/extracted-text`, so at this point there may be nothing
     * to scan. Reporting `clean` for a file that nothing has looked at
     * would be a false clean, so an attachment whose text has not arrived
     * is `pending`, and the caller that supplies the text brings the scan
     * with it.
     */
    const hasText = attachment.extracted_text.length > 0;
    const findings = hasText ? scanForSecrets(attachment.extracted_text) : [];
    const scanStatus = !hasText ? 'pending' : findings.length > 0 ? 'flagged' : 'clean';

    // A flagged attachment is escalated to `secret` so it inherits the strict
    // handling rules without waiting for a human to notice.
    const escalate = findings.length > 0 && attachment.classification !== 'secret';

    await this.attachments.recordScan(user, attachmentId, {
      status: 'ready',
      scanStatus,
      escalate,
    });

    return {
      id: attachmentId,
      status: 'ready',
      scanStatus,
      findings: findings.length,
    };
  }

  /**
   * Store the extracted text for an attachment and re-scan it.
   *
   * The browser extracts text for textual files and posts it here, which
   * keeps large binaries off the API path while still making logs and diffs
   * searchable.
   */
  async setExtractedText(
    user: AuthenticatedUser,
    attachmentId: string,
    extractedText: string,
  ): Promise<{ id: string; scanStatus: string; findings: number }> {
    await this.requireOwnedAttachment(user, attachmentId);

    const findings = scanForSecrets(extractedText);
    const scanStatus = findings.length > 0 ? 'flagged' : 'clean';

    await this.attachments.recordExtractedText(user, attachmentId, extractedText.slice(0, 200_000), {
      scanStatus,
      escalate: findings.length > 0,
    });

    return { id: attachmentId, scanStatus, findings: findings.length };
  }

  /**
   * Issue a download URL.
   *
   * A `secret` attachment requires an explicit reveal, which is written to
   * the audit log.
   */
  async createDownloadUrl(
    user: AuthenticatedUser,
    attachmentId: string,
    reveal = false,
  ): Promise<{ url: string; filename: string }> {
    const attachment = await this.requireAttachment(user, attachmentId);

    /**
     * The effective classification is the stricter of the attachment's own
     * and its article's.
     *
     * The attachment's classification is a snapshot of the article's at the
     * moment it was uploaded. If the article has since been escalated to
     * `secret`, the snapshot still says `client_internal`, so the file
     * would be downloadable without a reveal, and with nothing in the
     * audit log saying anybody looked at it. Taking the stricter of the
     * two closes that: an article that becomes restricted takes its files
     * with it.
     */
    const article = await this.requireArticle(user, attachment.article_id);
    const effective = stricterClassification(article.classification, attachment.classification);

    if (masksBody(effective) && !reveal) {
      throw new RefusalException(
        'restricted_content_not_revealed',
        'This attachment contains restricted content. Request an explicit reveal to download it.',
      );
    }

    if (masksBody(effective) && reveal) {
      await this.audit.recordSafely(user.id, 'attachment.reveal', 'attachment', attachment.id, {
        filename: attachment.filename,
        classification: effective,
      });
    }

    const url = await this.storage.createDownloadUrl(
      attachment.storage_key,
      attachment.filename,
    );

    return { url, filename: attachment.filename };
  }

  /**
   * Remove an attachment, file and row.
   *
   * The file goes first, and a file that cannot be removed is logged and
   * left behind: the row is going away either way, and an orphaned object
   * is recoverable. It is the same rule the cascade follows when an
   * article is deleted.
   */
  async remove(user: AuthenticatedUser, attachmentId: string): Promise<void> {
    const attachment = await this.requireOwnedAttachment(user, attachmentId);

    try {
      await this.storage.deleteObject(attachment.storage_key);
    } catch (error) {
      /**
       * The file could not be removed.
       *
       * The error is reduced before it is written: a storage error names
       * the bucket and the key, and the key is the path of a file in the
       * bucket.
       */
      this.logger.error({
        event: 'attachment.object_not_removed',
        outcome: 'error',
        attachment_id: attachment.id,
        ...describeError(error),
      });
    }

    await this.attachments.remove(user, attachmentId);

    /**
     * The row.
     *
     * A delete of stored data is a privileged action, and a privileged
     * action that leaves no record is one nobody can answer for.
     *
     * The filename is not in the row. It is the caller's own text, it is
     * never scanned for a credential, and the console resolves the label
     * from the attachment row anyway, so the row carries what the delete
     * was about instead: the classification, which says what was stored,
     * and the size, which says how much.
     */
    await this.audit.recordSafely(user.id, 'attachment.delete', 'attachment', attachment.id, {
      classification: attachment.classification,
      size_bytes: Number(attachment.size_bytes),
    });
  }

  /**
   * The attachments hanging off an article.
   *
   * A `secret` attachment is listed, but its download still requires an
   * explicit reveal: listing it says it exists, not what it contains.
   */
  async listForArticle(user: AuthenticatedUser, articleId: string): Promise<Attachment[]> {
    const rows = await this.attachments.listForArticle(user, articleId);

    return rows.map((row) => ({
      id: row.id,
      filename: row.filename,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes),
      classification: row.classification,
      scanStatus: row.scan_status,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    }));
  }

  /**
   * Remove every attachment of an article, files included.
   *
   * Deleting an article deletes its rows by cascade, but the files live in
   * the object bucket and have to be removed explicitly. A file that
   * cannot be removed is logged and left behind: the row is going away
   * either way, and an orphaned object is recoverable. A delete that
   * fails because the bucket was briefly unavailable is not acceptable.
   *
   * Returns how many files were removed, for the audit record.
   */
  async removeAllForArticle(user: AuthenticatedUser, articleId: string): Promise<number> {
    const attachments = await this.attachments.listForArticle(user, articleId);

    for (const attachment of attachments) {
      try {
        await this.storage.deleteObject(attachment.storage_key);
      } catch (error) {
        /**
         * The file could not be removed.
         *
         * The error is reduced before it is written: a storage error
         * names the bucket and the key, and the key is the path of a
         * file in the bucket.
         */
        this.logger.error({
          event: 'attachment.object_not_removed',
          outcome: 'error',
          attachment_id: attachment.id,
          article_id: articleId,
          ...describeError(error),
        });
      }
    }

    await this.attachments.removeAllForArticle(user, articleId);

    return attachments.length;
  }

  private async requireArticle(user: AuthenticatedUser, articleId: string) {
    const row = await this.articles.findById(user, articleId);
    if (!row) throw new NotFoundException('Article not found');
    return row;
  }

  /**
   * Record that an upload did not land.
   *
   * The row is left in place rather than deleted, so the failure is
   * visible: an attachment that says `failed` says why, and one that is
   * simply absent says nothing.
   */
  private async markFailed(user: AuthenticatedUser, attachmentId: string): Promise<void> {
    await this.attachments.recordScan(user, attachmentId, {
      status: 'failed',
      scanStatus: 'pending',
      escalate: false,
    });
  }

  private async requireAttachment(user: AuthenticatedUser, attachmentId: string) {
    const row = await this.attachments.findById(user, attachmentId);
    if (!row) throw new NotFoundException('Attachment not found');
    return row;
  }

  /**
   * An attachment the caller is allowed to change.
   *
   * A file belongs to whoever uploaded it. The article it hangs off is
   * not the same thing: the article read policy admits any published
   * article to any signed-in user, so the article being visible says
   * nothing about who may write the attachment on it. Without this check
   * a user with no grant on a client could overwrite another user's
   * extracted text and delete their file.
   *
   * An administrator may write any attachment, because the admin console
   * is there to deal with the ones that need attention.
   */
  private async requireOwnedAttachment(user: AuthenticatedUser, attachmentId: string) {
    const row = await this.requireAttachment(user, attachmentId);

    if (row.created_by !== user.id && !roleAtLeast(user.role, 'admin')) {
      throw new RefusalException(
        'not_the_attachment_owner',
        'This file belongs to somebody else. Only the person who uploaded it can change it.',
      );
    }

    return row;
  }
}
