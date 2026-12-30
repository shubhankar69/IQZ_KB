import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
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
import { VerificationService } from './verification.service';
import { CommentService } from './comment.service';
import { BookmarkService } from './bookmark.service';
import { ClickTrackingService } from './click-tracking.service';
import { CommentDto, VerifyDto } from './feedback.dto';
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
  CommentDto as CommentResponseDto,
  CommentPageDto,
  VerificationDto,
} from '../../common/dto/domain.dto';
import type { AuthenticatedUser } from '../../common/authenticated-user';

@ApiTags('feedback')
@ApiBearerAuth()
@Controller()
export class FeedbackController {
  constructor(
    private readonly verifications: VerificationService,
    private readonly comments: CommentService,
    private readonly bookmarks: BookmarkService,
    private readonly clicks: ClickTrackingService,
  ) {}

  @Post('articles/:id/verifications')
  @ApiOperation({
    summary: 'Say whether the fix worked',
    description:
      'Record what happened when the reader tried the fix. `worked` needs ' +
      'no explanation; the other two outcomes do, and a request that ' +
      'arrives without a note is refused with a 400.\n\n' +
      'The author of the article may not verify their own fix, and the ' +
      'request is refused with a 403. A credential in the note is ' +
      'removed before it is stored, and the removal is written to the ' +
      'audit log.\n\n' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiBody({ description: 'The verdict.', type: VerifyDto })
  @ApiResponse({
    status: 201,
    description: 'What the readers said about the fix, and the caller\'s own verdict.',
    type: VerificationDto,
  })
  @BadRequestResponse(
    'The verdict was refused: an outcome that is not in the vocabulary, or a note that was required and is missing.',
  )
  @ForbiddenResponse(
    'The role on the request is not one of `admin`, `editor` or `developer`, or the caller is the author of the article and may not verify their own fix.',
  )
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  async verify(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VerifyDto,
  ) {
    return this.verifications.verify(user, id, dto.outcome, dto.note ?? '');
  }

  @Get('articles/:id/verifications')
  @ApiOperation({
    summary: 'Read what the readers said about the fix',
    description:
      'How many readers said the fix worked, what the caller said about ' +
      'it, and the notes the readers who said it did not work left ' +
      'behind.\n\n' +
      'The notes of a `secret` article come back empty unless the caller ' +
      'asks for them to be revealed, and the reveal is written to the ' +
      'audit log.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiQuery({
    name: 'reveal',
    required: false,
    description:
      'Set to `true` to ask for the notes of a `secret` article. The ' +
      'reveal is written to the audit log. Any other value is treated as no.',
    type: String,
    enum: ['true', 'false'],
    example: 'false',
  })
  @ApiOkResponse({ description: 'What the readers said.', type: VerificationDto })
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async verificationSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('reveal') reveal?: string,
  ) {
    return this.verifications.verificationSummary(user, id, reveal === 'true');
  }

  @Get('articles/:id/comments')
  @ApiOperation({
    summary: 'List the comments on an article',
    description:
      'A page of the thread on an article. The thread is read by ' +
      'everybody, for as long as the article exists, so it is read a ' +
      'page at a time: the page holds the most recent comments, oldest ' +
      'first, so a reply follows the comment it answers.\n\n' +
      'The bodies of the comments on a `secret` article come back empty ' +
      'unless the caller asks for them to be revealed, and the reveal is ' +
      'written to the audit log.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiQuery({
    name: 'reveal',
    required: false,
    description:
      'Set to `true` to ask for the bodies of the comments on a `secret` ' +
      'article. The reveal is written to the audit log. Any other value ' +
      'is treated as no.',
    type: String,
    enum: ['true', 'false'],
    example: 'false',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'How many comments to return. The most are returned when this is not given.',
    type: String,
    example: '50',
  })
  @ApiQuery({
    name: 'offset',
    required: false,
    description:
      'How many of the most recent comments to skip. Zero returns the newest page.',
    type: String,
    example: '0',
  })
  @ApiOkResponse({ description: 'The page of comments.', type: CommentPageDto })
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async listComments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query('reveal') reveal?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.comments.listComments(
      user,
      id,
      reveal === 'true',
      limit === undefined ? undefined : Number(limit),
      offset === undefined ? undefined : Number(offset),
    );
  }

  /**
   * Add a comment to an article.
   *
   * A comment is cheap to write and expensive to keep: the thread is read
   * whole, by everybody, for as long as the article exists. The route is
   * limited more tightly than one in general so that filling a thread is
   * at least something a caller has to slow down.
   */
  @Post('articles/:id/comments')
  @ApiOperation({
    summary: 'Add a comment to an article',
    description:
      'Add a note to an article, or a reply to a note on it. A reply has ' +
      'to answer a comment on the same article, or the request is refused ' +
      'with a 400.\n\n' +
      'A credential in the body is removed before the comment is stored, ' +
      'and the removal is written to the audit log. The comment that ' +
      'comes back is the one that was stored.\n\n' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiBody({ description: 'The comment.', type: CommentDto })
  @ApiResponse({ status: 201, description: 'The comment, as it was written.', type: CommentResponseDto })
  @BadRequestResponse('The body was refused, or the reply answered a comment on another article.')
  @ForbiddenResponse('The role on the request is not one of `admin`, `editor` or `developer`.')
  @NotFoundResponse(
    'No article with that id or slug is visible to the caller, or the comment being answered is gone.',
  )
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  @Throttle({
    default: throttleLimit('comment'),
  })
  async addComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CommentDto,
  ) {
    return this.comments.addComment(user, id, dto.bodyMd, dto.parentId);
  }

  /**
   * Take a comment off the thread.
   *
   * The thread is read by everybody, for as long as the article exists, so
   * a comment that should not be there has to be able to go. The author of the
   * comment may delete it, and so may a curator.
   *
   * The comment is stamped rather than removed, so the deletion is on the
   * record, and the replies to it stay on the thread.
   */
  @Delete('articles/:id/comments/:commentId')
  @ApiOperation({
    summary: 'Delete a comment',
    description:
      'Take a comment off the thread of an article. The comment is ' +
      'stamped rather than removed, and the replies to it are left ' +
      'where they are.\n\n' +
      'Only the author of the comment or an editor may delete it. ' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiParam({
    name: 'commentId',
    description: "The comment's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The comment was deleted.', type: OkDto })
  @ForbiddenResponse(
    'The caller is not the author of the comment and is not a curator, or the role on the request is not one of `admin`, `editor` or `developer`.',
  )
  @NotFoundResponse(
    'No article with that id or slug is visible to the caller, or the comment is not on it.',
  )
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  async deleteComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('commentId') commentId: string,
  ) {
    await this.comments.deleteComment(user, id, commentId);
    return { ok: true };
  }

  /**
   * Bookmark an article.
   *
   * The roles are named because the write policy on bookmarks is the one
   * that requires a contributor. A reader who bookmarks an article would
   * otherwise reach the database and be refused there as a policy
   * violation: a 500 for something the caller got wrong, rather than the
   * 403 that says what was wrong.
   */
  @Post('articles/:id/bookmark')
  @ApiOperation({
    summary: 'Bookmark an article',
    description:
      'Add the article to the caller\'s bookmarks.\n\n' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiResponse({ status: 201, description: 'The article was bookmarked.', type: OkDto })
  @ForbiddenResponse('The role on the request is not one of `admin`, `editor` or `developer`.')
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  async bookmark(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.bookmarks.bookmark(user, id);
    return { ok: true };
  }

  @Delete('articles/:id/bookmark')
  @ApiOperation({
    summary: 'Remove an article from the caller\'s bookmarks',
    description:
      'Take the article out of the caller\'s bookmarks.\n\n' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiOkResponse({ description: 'The article was unbookmarked.', type: OkDto })
  @ForbiddenResponse('The role on the request is not one of `admin`, `editor` or `developer`.')
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  async removeBookmark(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.bookmarks.removeBookmark(user, id);
    return { ok: true };
  }

  @Get('me/bookmarks')
  @ApiOperation({
    summary: 'List the caller\'s bookmarks',
    description:
      'The ids of the articles the caller has bookmarked. It is a list of ' +
      'ids rather than of articles: the caller fetches the articles ' +
      'themselves.',
  })
  @ApiOkResponse({
    description: 'The ids of the bookmarked articles.',
    type: [String],
    example: ['6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c'],
  })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async listBookmarks(@CurrentUser() user: AuthenticatedUser) {
    return this.bookmarks.listBookmarks(user);
  }

  @Post('articles/:id/click')
  @ApiOperation({
    summary: 'Record that an article was opened from a search result',
    description:
      'Counts an impression that was clicked. It is how a result\'s ' +
      'popularity is worked out, and it is recorded against the caller\'s ' +
      'most recent search.\n\n' +
      'Any signed-in user may record a click. A click by a caller who has ' +
      'not searched recently is recorded nowhere.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiResponse({ status: 201, description: 'The click was recorded.', type: OkDto })
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async click(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.clicks.recordClick(user, id);
    return { ok: true };
  }
}
