import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsString, IsUUID, MaxLength, Min } from 'class-validator';

/**
 * Attachments' HTTP contract.
 */

/**
 * Step one of the upload.
 *
 * The browser asks for permission and a signed URL; the bytes never
 * travel through the API.
 */
export class UploadIntentDto {
  @ApiProperty({
    description: 'The article the file belongs to.',
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @IsUUID()
  articleId!: string;

  @ApiProperty({
    description: 'The name the file should be stored and downloaded under.',
    maxLength: 260,
    example: 'heap-dump.hprof',
  })
  @IsString()
  @MaxLength(260)
  filename!: string;

  @ApiProperty({
    description:
      'The media type of the file. It has to be one of the allowed types, ' +
      'and the upload has to carry the same one.',
    maxLength: 120,
    example: 'application/octet-stream',
  })
  @IsString()
  @MaxLength(120)
  mimeType!: string;

  @ApiProperty({
    description:
      'The size of the file, in bytes. It has to match the size of what ' +
      'is actually uploaded, or the upload is refused as interrupted.',
    type: Number,
    minimum: 1,
    example: 1_048_576,
  })
  @IsInt()
  @Min(1)
  sizeBytes!: number;
}

/**
 * The text the browser extracted from a textual file.
 *
 * Keeping large binaries off the API path while still making logs and
 * diffs searchable.
 */
export class ExtractedTextDto {
  @ApiProperty({
    description:
      'The text extracted from the file. It is scanned for secrets along ' +
      'with the bytes, and the scan result is returned.',
    maxLength: 200_000,
    example: 'java.lang.OutOfMemoryError: Java heap space\n\tat com.example.Service.run(Service.java:42)',
  })
  @IsString()
  @MaxLength(200_000)
  extractedText!: string;
}
