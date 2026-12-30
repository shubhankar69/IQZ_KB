import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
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
import { AttachmentsService } from './attachments.service';
import { ExtractedTextDto, UploadIntentDto } from './attachments.dto';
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
  AttachmentCompleteResponseDto,
  AttachmentDownloadDto,
  AttachmentExtractedTextResponseDto,
  UploadIntentResponseDto,
} from './attachments.response';
import type { AuthenticatedUser } from '../../common/authenticated-user';

@ApiTags('attachments')
@ApiBearerAuth()
@Controller('attachments')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  /**
   * Ask for a place to put a file.
   *
   * The bytes are the caller's to choose, so an upload is limited more
   * tightly than a route in general.
   */
  @Post('upload-intent')
  @ApiOperation({
    summary: 'Ask for a place to put a file',
    description:
      'The first step of an upload. The answer is a signed URL and the ' +
      'headers the upload has to carry, and the bytes themselves never ' +
      'travel through this API: the browser puts the file into storage ' +
      'itself.\n\n' +
      'The file is refused with a 400 when its media type is not one of ' +
      'the allowed ones, when it is empty, when it is larger than the ' +
      'deployment\'s limit, or when the article already has as many ' +
      'attachments as it is allowed.\n\n' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiBody({ description: 'The file to be uploaded.', type: UploadIntentDto })
  @ApiResponse({
    status: 201,
    description: 'Where to put the file.',
    type: UploadIntentResponseDto,
  })
  @BadRequestResponse(
    'The file was refused: a media type that is not allowed, an empty file, a file that is too large, or an article that already has as many attachments as it may.',
  )
  @ForbiddenResponse('The role on the request is not one of `admin`, `editor` or `developer`.')
  @NotFoundResponse('No article with that id.')
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  @Throttle({
    default: throttleLimit('attachmentWrite'),
  })
  async uploadIntent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UploadIntentDto,
  ) {
    return this.attachments.createUploadIntent(user, dto);
  }

  @Post(':id/complete')
  @ApiOperation({
    summary: 'Report that an upload finished',
    description:
      'The second step of an upload. The object is looked for in storage ' +
      'and checked against the size that was declared, and the file is ' +
      'scanned for secrets.\n\n' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: 'The attachment id the upload intent answered with.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiResponse({
    status: 201,
    description: 'The attachment, and where the secret scan has got to.',
    type: AttachmentCompleteResponseDto,
  })
  @BadRequestResponse(
    'The upload was refused: the object was not in storage, it was larger than the limit, or it was not the size that was declared.',
  )
  @ForbiddenResponse('The role on the request is not one of `admin`, `editor` or `developer`.')
  @NotFoundResponse('No attachment with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  async complete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.attachments.completeUpload(user, id);
  }

  @Post(':id/extracted-text')
  @ApiOperation({
    summary: 'Store the text extracted from a file',
    description:
      'The browser extracts the text from a textual file and posts it ' +
      'here. It keeps the large binaries off the API path and still makes ' +
      'the logs and the diffs searchable. The text is scanned for secrets ' +
      'along with the bytes.\n\n' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: 'The attachment id.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiBody({ description: 'The text.', type: ExtractedTextDto })
  @ApiResponse({
    status: 201,
    description: 'The attachment, and where the secret scan has got to.',
    type: AttachmentExtractedTextResponseDto,
  })
  @BadRequestResponse('The text broke a rule: it was longer than the limit.')
  @ForbiddenResponse('The role on the request is not one of `admin`, `editor` or `developer`.')
  @NotFoundResponse('No attachment with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  async setExtractedText(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ExtractedTextDto,
  ) {
    return this.attachments.setExtractedText(user, id, dto.extractedText);
  }

  @Get(':id/download')
  @ApiOperation({
    summary: 'Ask for a URL to download a file from',
    description:
      'The answer is a signed URL the browser fetches the file from. It ' +
      'is valid for a few minutes.\n\n' +
      'A file whose classification is stricter than its article\'s is ' +
      'refused with a 403 unless the caller asks for it to be revealed, and ' +
      'the reveal is written to the audit log.',
  })
  @ApiParam({
    name: 'id',
    description: 'The attachment id.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiQuery({
    name: 'reveal',
    required: false,
    description:
      'Set to `true` to ask for a file that holds restricted content. The ' +
      'reveal is written to the audit log. Any other value is treated as no.',
    type: String,
    enum: ['true', 'false'],
    example: 'false',
  })
  @ApiOkResponse({ description: 'The signed URL.', type: AttachmentDownloadDto })
  @BadRequestResponse('The id was not a uuid.')
  @ForbiddenResponse('The file holds restricted content and no reveal was asked for.')
  @NotFoundResponse('No attachment with that id, or the article it belongs to is gone.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async download(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('reveal') reveal?: string,
  ) {
    return this.attachments.createDownloadUrl(user, id, reveal === 'true');
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Remove an attachment',
    description:
      'Remove an attachment: the file and the row. The file goes first, ' +
      'and a file that cannot be removed is left behind rather than ' +
      'stranding the row.\n\n' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: 'The attachment id.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The attachment was removed.', type: OkDto })
  @BadRequestResponse('The id was not a uuid.')
  @ForbiddenResponse('The role on the request is not one of `admin`, `editor` or `developer`.')
  @NotFoundResponse('No attachment with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.attachments.remove(user, id);
    return { ok: true };
  }
}
