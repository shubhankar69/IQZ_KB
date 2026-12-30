import { Module } from '@nestjs/common';
import { TagsService } from './tags.service';
import { TagAssignmentService } from './tag-assignment.service';
import { TagDetectionService } from './tag-detection.service';
import { TagTaxonomyService } from './tag-taxonomy.service';
import { TagsController } from './tags.controller';
import { ArticleTagRepository } from './article-tag.repository';
import { TagAliasRepository } from './tag-alias.repository';
import { TagRepository } from './tag.repository';
import { TagSimilarityRepository } from './tag-similarity.repository';

/**
 * The taxonomy.
 *
 * Four services, one per concern: reading the tags, putting them on an
 * article, detecting them in pasted text, and curating them. The read
 * path and the assignment path are exported because the articles module
 * needs both; the curation tools are not, because only the taxonomy's own
 * controller uses them.
 */
@Module({
  providers: [
    TagsService,
    TagAssignmentService,
    TagDetectionService,
    TagTaxonomyService,
    TagRepository,
    ArticleTagRepository,
    TagAliasRepository,
    TagSimilarityRepository,
  ],
  controllers: [TagsController],
  exports: [TagsService, TagAssignmentService],
})
export class TagsModule {}
