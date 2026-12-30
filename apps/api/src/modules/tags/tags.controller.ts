import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { isUuid } from '@iqz-kb/shared';
import { TagsService } from './tags.service';
import { TagDetectionService } from './tag-detection.service';
import { TagTaxonomyService } from './tag-taxonomy.service';
import {
  CreateTagDto,
  DetectTagsDto,
  MergeTagsDto,
  PromoteTagDto,
  TagSimilarityDto,
  UpdateTagDto,
} from './tags.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { throttleLimit } from '../../common/throttle';
import {
  BadRequestResponse,
  ForbiddenResponse,
  InternalServerErrorResponse,
  NotFoundResponse,
  TooManyRequestsResponse,
  UnauthorizedResponse,
} from '../../common/swagger/api-responses';
import { OkDto } from '../../common/dto/errors.dto';
import {
  IgnoredTagSimilarityDto,
  TagDto,
  TagNearDuplicateDto,
} from '../../common/dto/domain.dto';
import { DetectedTagDto } from './tags.response';
import type { AuthenticatedUser } from '../../common/authenticated-user';

@ApiTags('tags')
@ApiBearerAuth()
@Controller('tags')
export class TagsController {
  constructor(
    private readonly tags: TagsService,
    private readonly detection: TagDetectionService,
    private readonly taxonomy: TagTaxonomyService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'List the tags',
    description:
      'The taxonomy, with the number of articles that carry each tag. It ' +
      'is ordered by the kind of tag and then by the name.',
  })
  @ApiOkResponse({ description: 'The tags.', type: [TagDto] })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async list() {
    return this.tags.list();
  }

  /**
   * Free-form tags that resemble a canonical one. The curator's worklist.
   *
   * It sorts the whole canonical set once for every free-form tag there
   * is, so it is limited more tightly than a route in general: it is the
   * curator's list, not a reader's, and the work it does grows with the
   * taxonomy rather than with the request.
   */
  @Get('near-duplicates')
  @ApiOperation({
    summary: 'List the free-form tags that resemble a canonical one',
    description:
      'The taxonomy rot the admin console exists to clean up: two tags ' +
      'that mean the same thing, each on a different set of articles.\n\n' +
      'The route is limited more tightly than one in general: it sorts the ' +
      'whole canonical set once for every free-form tag there is, so the ' +
      'work it does grows with the taxonomy rather than with the request.',
  })
  @ApiOkResponse({
    description: 'The pairs to look at.',
    type: [TagNearDuplicateDto],
  })
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Throttle({
    default: throttleLimit('nearDuplicates'),
  })
  async nearDuplicates() {
    return this.taxonomy.nearDuplicates();
  }

  /**
   * The pairs a curator has decided to leave alone.
   *
   * Listed so that the decision can be taken back: an ignore that cannot
   * be undone is a decision nobody can revisit.
   */
  @Get('near-duplicates/ignored')
  @ApiOperation({
    summary: 'List the pairs a curator has decided to leave alone',
    description:
      'The pairs that have been recorded as not worth merging, so that ' +
      'the decision can be taken back.',
  })
  @ApiOkResponse({
    description: 'The ignored pairs.',
    type: [IgnoredTagSimilarityDto],
  })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async ignoredNearDuplicates(@CurrentUser() user: AuthenticatedUser) {
    return this.taxonomy.ignoredSimilarities(user);
  }

  /**
   * Record that a pair is not a duplicate worth merging.
   *
   * The pair leaves the worklist, and the decision is on the record, so
   * that the next curator to see it does not have to make the same
   * judgement again.
   */
  @Post('near-duplicates/ignore')
  @ApiOperation({
    summary: 'Record that a pair is not worth merging',
    description:
      'Take a pair off the worklist. The decision is on the record, so ' +
      'that the next curator to see it does not have to make the same ' +
      'judgement again.\n\n' +
      'Requires one of the roles `admin` or `editor`.',
  })
  @ApiBody({ description: 'The pair.', type: TagSimilarityDto })
  @ApiResponse({ status: 201, description: 'The decision was recorded.', type: OkDto })
  @BadRequestResponse('The body was refused: an id that is not a uuid.')
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async ignoreSimilarity(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TagSimilarityDto,
  ) {
    await this.taxonomy.ignoreSimilarity(user, dto.tagId, dto.canonicalTagId);
    return { ok: true };
  }

  /**
   * Take a pair back off the ignored list.
   *
   * The pair is named in the query, like the other two-id deletes in the
   * system.
   */
  @Delete('near-duplicates/ignore')
  @ApiOperation({
    summary: 'Take a pair back off the ignored list',
    description:
      'Undo a decision that a pair is not worth merging, so that the pair ' +
      'is on the worklist again.\n\n' +
      'Requires one of the roles `admin` or `editor`.',
  })
  @ApiQuery({
    name: 'tagId',
    required: true,
    description: 'The free-form tag.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiQuery({
    name: 'canonicalTagId',
    required: true,
    description: 'The canonical tag it resembles.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @ApiOkResponse({ description: 'The decision was taken back.', type: OkDto })
  @BadRequestResponse('An id was not a uuid.')
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async unignoreSimilarity(
    @CurrentUser() user: AuthenticatedUser,
    @Query('tagId') tagId: string,
    @Query('canonicalTagId') canonicalTagId: string,
  ) {
    // Both are uuids. Checked here, because they are compared against
    // uuid columns and a value that is not one is an error inside
    // Postgres rather than a bad request at the edge.
    for (const [name, value] of [
      ['tagId', tagId],
      ['canonicalTagId', canonicalTagId],
    ] as const) {
      if (!isUuid(value)) {
        throw new BadRequestException(`"${name}" must be a uuid.`);
      }
    }

    await this.taxonomy.unignoreSimilarity(user, tagId, canonicalTagId);
    return { ok: true };
  }

  /**
   * Create a tag.
   *
   * Curated kinds only: a free-form tag is created as a side effect of
   * writing an article, where the author has no say over the taxonomy.
   */
  @Post()
  @ApiOperation({
    summary: 'Create a tag',
    description:
      'Create a tag in the taxonomy. A free-form tag is created as a side ' +
      'effect of writing an article, where the author has no say over the ' +
      'taxonomy.\n\n' +
      'A tag with neither a name nor a slug is refused with a 400, and so ' +
      'is a slug that is already taken.\n\n' +
      'Requires one of the roles `admin` or `editor`.',
  })
  @ApiBody({ description: 'The tag.', type: CreateTagDto })
  @ApiResponse({ status: 201, description: 'The tag, as it was created.', type: TagDto })
  @BadRequestResponse(
    'The body was refused: a tag with no name and no slug, or a slug that is already taken.',
  )
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateTagDto) {
    return this.taxonomy.create(user, dto);
  }

  /**
   * Find the exception names in a block of text.
   *
   * The text is scanned for exception names and every candidate that is
   * found is resolved against the taxonomy, one query at a time. How many
   * candidates there are is the caller's to choose, so how many queries
   * are made is too, and the route is limited more tightly than one in
   * general.
   */
  @Post('detect')
  @ApiOperation({
    summary: 'Find the tags in a block of text',
    description:
      'Scan a block of text for exception names, error codes and ' +
      'technology names, and resolve each of them against the taxonomy.\n\n' +
      'Every candidate that is found is resolved with a query of its own, ' +
      'so how many candidates there are is the caller\'s to choose, and ' +
      'the route is limited more tightly than one in general.',
  })
  @ApiBody({ description: 'The text.', type: DetectTagsDto })
  @ApiResponse({
    status: 201,
    description:
      'The tags that were found. An empty array means nothing was found.',
    type: [DetectedTagDto],
  })
  @BadRequestResponse('The body was refused: the text was longer than the limit.')
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Throttle({
    default: throttleLimit('detect'),
  })
  async detect(@CurrentUser() user: AuthenticatedUser, @Body() dto: DetectTagsDto) {
    return this.detection.detect(user, dto.text);
  }

  @Post('merge')
  @ApiOperation({
    summary: 'Merge one tag into another',
    description:
      'Take a tag out of circulation and file its articles under a ' +
      'canonical tag instead. The target has to be a curated tag: a ' +
      'free-form tag cannot be the target of a merge, and the request is ' +
      'refused with a 400 that says to promote it first.\n\n' +
      'Requires one of the roles `admin` or `editor`.',
  })
  @ApiBody({ description: 'The two tags.', type: MergeTagsDto })
  @ApiResponse({ status: 201, description: 'The tags were merged.', type: OkDto })
  @BadRequestResponse(
    'The body was refused: a tag merged into itself, or a free-form tag named as the target.',
  )
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @NotFoundResponse('One of the two tags does not exist.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async merge(@CurrentUser() user: AuthenticatedUser, @Body() dto: MergeTagsDto) {
    await this.taxonomy.merge(user, dto.aliasTagId, dto.canonicalTagId);
    return { ok: true };
  }

  /**
   * One tag.
   */
  @Get(':id')
  @ApiOperation({
    summary: 'Read one tag',
    description: 'One tag, read on its own.',
  })
  @ApiParam({
    name: 'id',
    description: "The tag's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The tag.', type: TagDto })
  @BadRequestResponse('The id was not a uuid.')
  @NotFoundResponse('No tag with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async get(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tags.get(user, id);
  }

  /**
   * Edit a tag.
   *
   * Its display name, its slug, or its kind. The articles that carry it
   * are unaffected: they reference it by id.
   */
  @Patch(':id')
  @ApiOperation({
    summary: 'Edit a tag',
    description:
      'Change a tag\'s display name, its slug, or its kind. The articles ' +
      'that carry it are unaffected: they reference it by id.\n\n' +
      'A patch that carries none of the three fields is refused with a ' +
      '400, and so is a change of kind for a tag that articles are filed ' +
      'under.\n\n' +
      'Requires one of the roles `admin` or `editor`.',
  })
  @ApiParam({
    name: 'id',
    description: "The tag's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiBody({ description: 'The change.', type: UpdateTagDto })
  @ApiOkResponse({ description: 'The tag, as it now stands.', type: TagDto })
  @BadRequestResponse(
    'The body was refused: the patch carried nothing to change, a name or a slug came out empty, the slug is already taken, or the kind of a tag that articles are filed under was changed.',
  )
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @NotFoundResponse('No tag with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTagDto,
  ) {
    return this.taxonomy.update(user, id, dto);
  }

  @Post(':id/promote')
  @ApiOperation({
    summary: 'Promote a free-form tag',
    description:
      'Promote a free-form tag into the taxonomy. It stops being a tag ' +
      'the detector happened to invent and becomes part of the curated ' +
      'taxonomy.\n\n' +
      'A free-form kind is refused with a 400: a promotion makes a tag ' +
      'curated, and a curated tag that is also free-form is a ' +
      'contradiction.\n\n' +
      'Requires one of the roles `admin` or `editor`.',
  })
  @ApiParam({
    name: 'id',
    description: "The tag's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiBody({ description: 'The kind to promote it to.', type: PromoteTagDto })
  @ApiResponse({ status: 201, description: 'The tag was promoted.', type: OkDto })
  @BadRequestResponse(
    'The body was refused: a kind that is not in the vocabulary, or a kind that is free-form, which is not a kind a tag can be promoted to.',
  )
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @NotFoundResponse('No tag with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async promote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PromoteTagDto,
  ) {
    await this.taxonomy.promote(user, id, dto.kind);
    return { ok: true };
  }

  /**
   * Delete a tag.
   *
   * The articles keep their content; they just stop being filed under this
   * tag. A curated tag that articles are filed under is refused: merging
   * it into its replacement is the better answer there.
   */
  @Delete(':id')
  @ApiOperation({
    summary: 'Delete a tag',
    description:
      'Delete a tag. The articles that carried it keep their content; ' +
      'they just stop being filed under it.\n\n' +
      'A curated tag that articles are filed under is refused with a 400: ' +
      'merging it into the tag that should replace it is the better answer ' +
      'there. So is a tag that aliases point at: the alias would resolve ' +
      'to nothing, and the next article that used the old spelling would ' +
      'be filed under a tag that appears in no taxonomy list.\n\n' +
      'Requires one of the roles `admin` or `editor`.',
  })
  @ApiParam({
    name: 'id',
    description: "The tag's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The tag was deleted.', type: OkDto })
  @BadRequestResponse(
    'The tag is curated and articles are filed under it, or aliases point at it.',
  )
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @NotFoundResponse('No tag with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.taxonomy.remove(user, id);
    return { ok: true };
  }
}
