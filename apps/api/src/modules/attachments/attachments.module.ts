import { Module } from '@nestjs/common';
import { StorageService } from './storage.service';
import { AttachmentsService } from './attachments.service';
import { AttachmentsController } from './attachments.controller';
import { OBJECT_STORAGE } from './object-storage';
import { ArticleRepositoryModule } from '../articles/article-repository.module';
import { AttachmentRepository } from './attachment.repository';

@Module({
  imports: [ArticleRepositoryModule],
  providers: [
    // The implementation is bound to the interface token, so every caller
    // depends on `ObjectStorage` and none of them depend on the S3 client.
    { provide: OBJECT_STORAGE, useClass: StorageService },
    AttachmentsService,
    AttachmentRepository,
  ],
  controllers: [AttachmentsController],
  exports: [AttachmentsService],
})
export class AttachmentsModule {}
