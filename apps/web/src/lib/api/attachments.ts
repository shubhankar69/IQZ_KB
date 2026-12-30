import { get, post } from './request';

/**
 * Attachments.
 *
 * The file bytes never travel through the API: the browser asks for an
 * upload intent, puts the file in the bucket itself with the returned
 * signed URL, and then tells the API it is done.
 */
export const attachmentApi = {
  uploadIntent: (payload: {
    articleId: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  }) =>
    post<{ attachmentId: string; uploadUrl: string; headers: Record<string, string> }>(
      '/attachments/upload-intent',
      payload,
    ),

  completeUpload: (attachmentId: string) =>
    post<{ id: string; status: string; scanStatus: string; findings: number }>(
      `/attachments/${encodeURIComponent(attachmentId)}/complete`,
    ),

  downloadUrl: (attachmentId: string, reveal = false) =>
    get<{ url: string; filename: string }>(
      `/attachments/${encodeURIComponent(attachmentId)}/download`,
      reveal ? { reveal: 'true' } : undefined,
    ),
};
