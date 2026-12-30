import { ApiProperty } from '@nestjs/swagger';

/**
 * The attachments' answers.
 *
 * The bytes of a file never travel through this API. The browser asks
 * for permission and a signed URL, puts the file into storage itself,
 * and then reports that it has done so. That keeps a large upload off
 * the API's connection pool and keeps the API out of the business of
 * relaying bytes.
 */

/**
 * Where to put the file.
 */
export class UploadIntentResponseDto {
  @ApiProperty({
    description:
      'The id of the attachment record. It is what the completion and the ' +
      'extracted-text calls name.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  attachmentId!: string;

  @ApiProperty({
    description:
      'The signed URL the browser puts the file at. It is valid for a few ' +
      'minutes only.',
    example:
      'https://storage.example.com/iqz-kb/attachments/6f1d2c3b/heap-dump.hprof?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=300',
  })
  uploadUrl!: string;

  @ApiProperty({
    description:
      'The headers the upload has to carry. The content type has to match ' +
      'the one that was declared, or the upload is refused.',
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { 'Content-Type': 'application/octet-stream' },
  })
  headers!: Record<string, string>;
}

/**
 * The result of reporting an upload finished.
 */
export class AttachmentCompleteResponseDto {
  @ApiProperty({ description: 'The attachment id.', format: 'uuid', example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c' })
  id!: string;

  @ApiProperty({
    description:
      'Whether the file is available. It is `ready` once the object has ' +
      'been found in storage at the size that was declared.',
    enum: ['pending', 'ready', 'failed'],
    example: 'ready',
  })
  status!: string;

  @ApiProperty({
    description:
      'Where the secret scan has got to with the file. It is `pending` ' +
      'until the scan has run.',
    enum: ['pending', 'clean', 'flagged', 'blocked'],
    example: 'clean',
  })
  scanStatus!: string;

  @ApiProperty({
    description:
      'How many secrets the scan found in the file.',
    example: 0,
  })
  findings!: number;
}

/**
 * The result of storing the text extracted from a file.
 */
export class AttachmentExtractedTextResponseDto {
  @ApiProperty({ description: 'The attachment id.', format: 'uuid', example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c' })
  id!: string;

  @ApiProperty({
    description:
      'Where the secret scan has got to with the file. The text is scanned ' +
      'as well as the bytes.',
    enum: ['clean', 'flagged'],
    example: 'clean',
  })
  scanStatus!: string;

  @ApiProperty({
    description: 'How many secrets the scan found in the text.',
    example: 0,
  })
  findings!: number;
}

/**
 * A URL the file can be fetched from.
 */
export class AttachmentDownloadDto {
  @ApiProperty({
    description:
      'The signed URL the browser fetches the file from. It is valid for a ' +
      'few minutes only.',
    example:
      'https://storage.example.com/iqz-kb/attachments/6f1d2c3b/heap-dump.hprof?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=300',
  })
  url!: string;

  @ApiProperty({
    description: 'The name the file should be saved under.',
    example: 'heap-dump.hprof',
  })
  filename!: string;
}
