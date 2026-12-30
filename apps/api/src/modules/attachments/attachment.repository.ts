import { Injectable } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import type { DataClassification } from '@iqz-kb/shared';
import type { AttachmentSelect, Database } from '../../db/types';
import { withUser } from '../../db/database';
import { createStamp, deleteStamp, updateStamp } from '../../db/audit-columns';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * Data access for the `attachments` table.
 *
 * A file goes through three states: it is offered, it is uploaded, and
 * it is scanned. Each of those is a write to the same row, and the scan
 * is the one that can escalate the file's classification, so the write
 * that changes the classification lives here, next to the read that
 * reports it.
 */
@Injectable()
export class AttachmentRepository {
  constructor(private readonly db: Kysely<Database>) {}

  /**
   * The files hanging off an article.
   */
  async listForArticle(user: AuthenticatedUser, articleId: string): Promise<AttachmentSelect[]> {
    return withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('attachments')
        .where('attachments.deleted_at', 'is', null)
        .selectAll()
        .where('article_id', '=', articleId)
        .orderBy('created_at')
        .execute(),
    );
  }

  async findById(
    user: AuthenticatedUser,
    id: string,
  ): Promise<AttachmentSelect | undefined> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .selectFrom('attachments')
        .where('attachments.deleted_at', 'is', null)
        .selectAll()
        .where('id', '=', id)
        .execute(),
    );

    return rows[0];
  }

  async create(
    user: AuthenticatedUser,
    values: {
      article_id: string;
      filename: string;
      mime_type: string;
      size_bytes: number;
      storage_key: string;
      classification: DataClassification;
    },
  ): Promise<{ id: string }> {
    const rows = await withUser(this.db, user.id, (trx) =>
      trx
        .insertInto('attachments')
        .values({
          ...values,
          status: 'pending',
          scan_status: 'pending',
          ...createStamp(user.id),
        })
        .returning('id')
        .execute(),
    );

    return rows[0]!;
  }

  /**
   * The scan result, and the classification it implies.
   *
   * A file whose text matched a secret pattern is escalated to `secret`,
   * so it inherits the strict handling without waiting for a human to
   * notice.
   */
  async recordScan(
    user: AuthenticatedUser,
    id: string,
    result: {
      status: 'ready' | 'failed';
      scanStatus: 'pending' | 'clean' | 'flagged';
      escalate: boolean;
    },
  ): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('attachments')
        .set({
          status: result.status,
          scan_status: result.scanStatus,
          ...(result.escalate ? { classification: 'secret' as DataClassification } : {}),
          ...updateStamp(user.id),
        })
        .where('id', '=', id)
        .execute(),
    );
  }

  /**
   * The text extracted from a file, and the scan it implies.
   */
  async recordExtractedText(
    user: AuthenticatedUser,
    id: string,
    extractedText: string,
    result: { scanStatus: 'clean' | 'flagged'; escalate: boolean },
  ): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('attachments')
        .set({
          extracted_text: extractedText,
          scan_status: result.scanStatus,
          ...(result.escalate ? { classification: 'secret' as DataClassification } : {}),
          ...updateStamp(user.id),
        })
        .where('id', '=', id)
        .execute(),
    );
  }

  /**
   * Delete a file.
   *
   * The row is kept, stamped, and hidden, so the removal is on the record
   * rather than only the absence of the row. The file itself is removed
   * from the object bucket by the caller, before this.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      trx
        .updateTable('attachments')
        .set(deleteStamp(user.id))
        .where('id', '=', id)
        .execute(),
    );
  }

  /**
   * Delete every file of an article.
   *
   * The person removing an article is not always the person who uploaded
   * its files, and the write policy says the uploader owns the file. So
   * the removal goes through a helper that writes the rows of the one
   * article it is given, rather than through an ordinary write.
   */
  async removeAllForArticle(user: AuthenticatedUser, articleId: string): Promise<void> {
    await withUser(this.db, user.id, (trx) =>
      sql`select app_soft_delete_attachments(${articleId})`.execute(trx),
    );
  }
}
