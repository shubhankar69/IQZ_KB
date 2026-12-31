import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import type { DataClassification } from '../../shared';
import type { AttachmentSelect } from '../../db/types';
import { asAttachment } from '../../db/types';
import { withUser } from '../../db/database';
import { articleScope } from '../../db/visibility';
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
 *
 * A file is visible when the article it hangs off is, which is what the
 * policies say and what the queries here say as well.
 */
@Injectable()
export class AttachmentRepository {
  constructor(private readonly db: PrismaClient) {}

  /**
   * The files hanging off an article.
   */
  async listForArticle(user: AuthenticatedUser, articleId: string): Promise<AttachmentSelect[]> {
    const rows = await withUser(this.db, user.id, async (tx) =>
      tx.attachments.findMany({
        where: {
          deleted_at: null,
          article_id: articleId,
          articles: { is: await articleScope(tx, user) },
        },
        orderBy: { created_at: 'asc' },
      }),
    );

    return rows.map(asAttachment);
  }

  async findById(
    user: AuthenticatedUser,
    id: string,
  ): Promise<AttachmentSelect | undefined> {
    const row = await withUser(this.db, user.id, async (tx) =>
      tx.attachments.findFirst({
        where: { deleted_at: null, id, articles: { is: await articleScope(tx, user) } },
      }),
    );

    return row ? asAttachment(row) : undefined;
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
    const row = await withUser(this.db, user.id, (tx) =>
      tx.attachments.create({
        data: {
          ...values,
          /**
           * The size is a `bigint` column.
           *
           * Prisma hands a `bigint` back as a JavaScript `bigint`, and the
           * column takes one, so the number the caller has is converted
           * rather than left for the driver to guess at. The size is
           * validated as an integer before it gets here, so the conversion
           * cannot fail on a fraction.
           */
          size_bytes: BigInt(values.size_bytes),
          status: 'pending',
          scan_status: 'pending',
          ...createStamp(user.id),
        },
        select: { id: true },
      }),
    );

    return row;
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
    const data: Prisma.attachmentsUncheckedUpdateInput = {
      status: result.status,
      scan_status: result.scanStatus,
      ...(result.escalate ? { classification: 'secret' as DataClassification } : {}),
      ...updateStamp(user.id),
    };

    await withUser(this.db, user.id, (tx) => tx.attachments.updateMany({ where: { id }, data }));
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
    const data: Prisma.attachmentsUncheckedUpdateInput = {
      extracted_text: extractedText,
      scan_status: result.scanStatus,
      ...(result.escalate ? { classification: 'secret' as DataClassification } : {}),
      ...updateStamp(user.id),
    };

    await withUser(this.db, user.id, (tx) => tx.attachments.updateMany({ where: { id }, data }));
  }

  /**
   * Delete a file.
   *
   * The row is kept, stamped, and hidden, so the removal is on the record
   * rather than only the absence of the row. The file itself is removed
   * from the object bucket by the caller, before this.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    const data: Prisma.attachmentsUncheckedUpdateInput = deleteStamp(user.id);

    await withUser(this.db, user.id, (tx) => tx.attachments.updateMany({ where: { id }, data }));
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
    await withUser(this.db, user.id, (tx) =>
      tx.$queryRaw`select app_soft_delete_attachments(${articleId}::uuid)`,
    );
  }
}
