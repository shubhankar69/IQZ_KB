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
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  ARTICLE_STATUSES,
  isUuid,
  limitParam,
  numberParam,
  offsetParam,
  PAGINATION,
  type ArticleStatus,
} from '../../shared';
import { ArticlesService } from './articles.service';
import { ArticleBodyDto, ArticlePatchDto, DuplicateCheckDto } from './articles.dto';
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
import {
  ArticleDto,
  ArticleRevisionDto,
  ArticleSummaryDto,
  RelatedArticleDto,
} from '../../common/dto/domain.dto';
import { OkDto } from '../../common/dto/errors.dto';
import { CreatedShareLinkDto, ShareLinkDto } from './articles.response';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The articles.
 *
 * Every route here is authenticated with the bearer token, and the ones
 * that write are restricted to the roles that are allowed to contribute:
 * an author, an editor or an administrator.
 */
@ApiTags('articles')
@ApiBearerAuth()
@Controller('articles')
export class ArticlesController {
  constructor(private readonly articles: ArticlesService) {}

  @Get()
  @ApiOperation({
    summary: 'List articles',
    description:
      'The articles the caller may see. The answer is a plain array: there ' +
      'is no envelope and no total, so a client that needs to know whether ' +
      'there is more asks for one page further than the last one it got.\n\n' +
      'Only `published` articles are returned unless a status is named. ' +
      'The list is ordered by the date the article was last changed, newest ' +
      'first.\n\n' +
      'A `secret` article is in the list for a curator, which is an ' +
      'administrator or an editor, and for its own author. It is not in ' +
      'the list for anybody else. It stays reachable by its id or its slug, ' +
      'so a curator hands one over as a link.',
  })
  @ApiQuery({
    name: 'clientId',
    required: false,
    description: 'Only articles attributed to this client.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiQuery({
    name: 'projectId',
    required: false,
    description: 'Only articles attributed to this project.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    description:
      'Only articles in this state. The default is `published`, so a ' +
      'draft is not listed unless it is asked for.',
    enum: [...ARTICLE_STATUSES],
    example: 'published',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: `How many articles to return. Defaults to ${PAGINATION.defaultLimit} and is capped at ${PAGINATION.maxLimit}. A value that is not a number is ignored.`,
    type: Number,
    minimum: 1,
    maximum: PAGINATION.maxLimit,
    example: 50,
  })
  @ApiQuery({
    name: 'offset',
    required: false,
    description: `How many articles to skip. Defaults to 0 and is capped at ${PAGINATION.maxOffset}. A value that is not a number is ignored.`,
    type: Number,
    minimum: 0,
    maximum: PAGINATION.maxOffset,
    example: 0,
  })
  @ApiOkResponse({
    description: 'The articles on this page.',
    type: [ArticleSummaryDto],
  })
  @BadRequestResponse(
    'A filter was refused: a `clientId` or `projectId` that is not a uuid, or a `status` that is not one of the four states.',
  )
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('clientId') clientId?: string,
    @Query('projectId') projectId?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    /**
     * Every value here is checked before it reaches the database.
     *
     * A `status` that is not one of the four is not a status, a
     * `clientId` that is not a uuid is not a client, and a `limit` that is
     * not a number is not a limit. Left unchecked they reach Postgres as
     * parameters and come back as errors: a 500 for something the caller
     * got wrong.
     */
    const parsedStatus = status && ARTICLE_STATUSES.includes(status as ArticleStatus)
      ? (status as ArticleStatus)
      : undefined;

    if (status && !parsedStatus) {
      throw new BadRequestException(
        `"${status}" is not an article status. Use one of: ${ARTICLE_STATUSES.join(', ')}.`,
      );
    }

    for (const [name, value] of [
      ['clientId', clientId],
      ['projectId', projectId],
    ] as const) {
      if (value && !isUuid(value)) {
        throw new BadRequestException(`"${name}" must be a uuid.`);
      }
    }

    return this.articles.list(user, {
      clientId,
      projectId,
      status: parsedStatus,
      limit: limitParam(limit),
      offset: offsetParam(offset),
    });
  }

  @Get(':idOrSlug')
  @ApiOperation({
    summary: 'Read an article',
    description:
      'One article, by its id or by its slug. The body of a `secret` ' +
      'article comes back empty unless the caller asks for it to be ' +
      'revealed, and the reveal is written to the audit log.\n\n' +
      'A caller who holds a share link for a `secret` article may read it ' +
      'with the link\'s token, whatever their access to its client. The ' +
      'token travels in the `X-Share-Token` header, not in the URL, and it ' +
      'opens that one article and nothing else.',
  })
  @ApiHeader({
    name: 'X-Share-Token',
    required: false,
    description:
      "The token of a share link for this article. Any signed-in caller who " +
      'holds a live token may read the article it names.',
    example: 'qjK8vN2pXw7rT4mY9cB1fH3gD5sA6kL8zP0eU2iO4wR6',
  })
  @ApiParam({
    name: 'idOrSlug',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiQuery({
    name: 'reveal',
    required: false,
    description:
      'Set to `true` to ask for the body of a `secret` article. The reveal ' +
      'is written to the audit log. Any other value is treated as no.',
    type: String,
    enum: ['true', 'false'],
    example: 'false',
  })
  @ApiOkResponse({ description: 'The article.', type: ArticleDto })
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('idOrSlug') idOrSlug: string,
    @Query('reveal') reveal?: string,
  ) {
    return this.articles.get(user, idOrSlug, reveal === 'true');
  }

  @Post()
  @ApiOperation({
    summary: 'Write an article',
    description:
      'Write a new article. It starts as a draft and is published with a ' +
      'separate call.\n\n' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiBody({
    description: 'The article.',
    type: ArticleBodyDto,
  })
  @ApiResponse({
    status: 201,
    description: 'The article, as it was written.',
    type: ArticleDto,
  })
  @BadRequestResponse(
    'The body was refused: a field that broke its rule, or a project named without the client that owns it.',
  )
  @ForbiddenResponse('The role on the request is not one of `admin`, `editor` or `developer`.')
  @NotFoundResponse(
    'The client or the project the article names is not one the caller may see.',
  )
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  @Throttle({
    default: throttleLimit('articleWrite'),
  })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: ArticleBodyDto) {
    return this.articles.create(user, dto);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edit an article',
    description:
      'Change an article. A field that is left out keeps its value; a field ' +
      'that is sent as `null` clears it, where the field accepts a null.\n\n' +
      'Only the author of the article or an editor may change it. ' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiBody({
    description: 'The fields to change.',
    type: ArticlePatchDto,
  })
  @ApiOkResponse({ description: 'The article, as it now stands.', type: ArticleDto })
  @BadRequestResponse(
    'The body was refused: a field that broke its rule, or a project named without the client that owns it.',
  )
  @ForbiddenResponse(
    'The role on the request is not one of `admin`, `editor` or `developer`, or the caller is neither the author nor an editor.',
  )
  @NotFoundResponse(
    'No article with that id or slug is visible to the caller, or the client or the project the patch names is not one the caller may see.',
  )
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  @Throttle({
    default: throttleLimit('articleWrite'),
  })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ArticlePatchDto,
  ) {
    return this.articles.update(user, id, dto);
  }

  @Get(':id/revisions')
  @ApiOperation({
    summary: 'Read an article\'s revision history',
    description:
      'Every write to an article snapshots it, so this is the answer to ' +
      '"what did this say last month?". The snapshot itself is not returned: ' +
      'only what changed, who changed it and when.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({
    description: 'The revisions, oldest first.',
    type: [ArticleRevisionDto],
  })
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async revisions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.articles.revisions(user, id);
  }

  /**
   * The articles related to this one.
   *
   * The list under an article: the other articles about the same
   * failure, across clients as well as within one. The reader sees what
   * they may see, which is decided by the read rules and not by the
   * query.
   *
   * A request that carries a share link's token gets an empty list. The
   * link opens the one article, and the list is a way into others.
   */
  @Get(':idOrSlug/related')
  @ApiOperation({
    summary: 'List the articles related to one article',
    description:
      'The other articles about the same failure: the same error verbatim, ' +
      'the same error with the frames moved, or the same problem in ' +
      'different words. They are found by the same signals the search ' +
      'uses, so an article a search would have found is an article that is ' +
      'listed here.\n\n' +
      'The list is empty when the request carries a share link\'s token. A ' +
      'link opens the one article, and the list is a way into others.',
  })
  @ApiParam({
    name: 'idOrSlug',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description:
      'How many related articles to return. Defaults to 6 and is capped at 12.',
    type: Number,
    minimum: 1,
    maximum: 12,
    example: 6,
  })
  @ApiOkResponse({
    description: 'The related articles.',
    type: [RelatedArticleDto],
  })
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async related(
    @CurrentUser() user: AuthenticatedUser,
    @Param('idOrSlug') idOrSlug: string,
    @Query('limit') limit?: string,
  ) {
    return this.articles.related(user, idOrSlug, numberParam(limit));
  }

  /**
   * Record that the article was opened.
   *
   * A view is a reader arriving, so it is counted here rather than on the
   * read: the article is fetched again whenever something about it
   * changes, and counting those fetches counted the refetches.
   *
   * The answer is "noted", and the counting happens afterwards. Any
   * reader may record a view (a viewer may read an article), so there is
   * no `@Roles()` on this route.
   *
   * The id is validated here because this is the one article route that
   * looks the article up by id alone: a value that is not a uuid would
   * otherwise reach Postgres and come back as a 500.
   */
  @Post(':id/view')
  @ApiOperation({
    summary: 'Record that an article was opened',
    description:
      'Counts a view of the article. It is counted here rather than on the ' +
      'read, so that refetching an article does not count as another ' +
      'reader arriving.\n\n' +
      'Any signed-in user may record a view. A view of a draft is not ' +
      'counted.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id. It has to be a uuid; a slug is refused.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiResponse({ status: 201, description: 'The view was noted.', type: OkDto })
  @BadRequestResponse('The id was not a uuid.')
  @NotFoundResponse('No article with that id is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async recordView(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.articles.recordView(user, id);
    return { ok: true };
  }

  @Post(':id/publish')
  @ApiOperation({
    summary: 'Publish an article',
    description:
      'Publish a draft. An article that is not a draft is refused with a ' +
      '400, and the answer says how an article in that state comes back.\n\n' +
      'Only the author of the article or an editor may publish it. ' +
      'Requires one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiResponse({ status: 201, description: 'The published article.', type: ArticleDto })
  @BadRequestResponse('The article is not a draft, so there is nothing to publish.')
  @ForbiddenResponse(
    'The role on the request is not one of `admin`, `editor` or `developer`, or the caller is neither the author nor an editor.',
  )
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  async publish(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.articles.publish(user, id);
  }

  @Post(':id/outdated')
  @ApiOperation({
    summary: 'Mark an article outdated',
    description:
      'Flag an article as no longer current. It stays readable and it is ' +
      'demoted in the search results.\n\n' +
      'Only a curator may do this. Requires one of the roles `admin` or ' +
      '`editor`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiResponse({ status: 201, description: 'The article, as it now stands.', type: ArticleDto })
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async markOutdated(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.articles.markOutdated(user, id);
  }

  /**
   * Mark an outdated article current again.
   *
   * The same permission as marking one outdated: only a curator can
   * take an article out of date, and only a curator can put it back.
   */
  @Post(':id/current')
  @ApiOperation({
    summary: 'Mark an article current again',
    description:
      'Take the outdated flag off an article. An article that is not ' +
      'outdated is refused with a 400.\n\n' +
      'Only a curator may do this. Requires one of the roles `admin` or ' +
      '`editor`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiResponse({ status: 201, description: 'The article, as it now stands.', type: ArticleDto })
  @BadRequestResponse('The article is not outdated, so there is nothing to mark current.')
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async markCurrent(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.articles.markCurrent(user, id);
  }

  @Post(':id/archive')
  @ApiOperation({
    summary: 'Archive an article',
    description:
      'Take an article out of circulation. It stops appearing in the ' +
      'ordinary lists and in the search results, and it keeps its content.\n\n' +
      'Only a curator may do this. Requires one of the roles `admin` or ' +
      '`editor`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiResponse({ status: 201, description: 'The article, as it now stands.', type: ArticleDto })
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async archive(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.articles.archive(user, id);
  }

  /**
   * Put an archived article back in circulation.
   *
   * The same permission as archiving: only a curator can take an
   * article out of circulation, and only a curator can put it back.
   */
  @Post(':id/restore')
  @ApiOperation({
    summary: 'Restore an archived article',
    description:
      'Put an archived article back in circulation. An article that is not ' +
      'archived is refused with a 400.\n\n' +
      'Only a curator may do this. Requires one of the roles `admin` or ' +
      '`editor`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiResponse({ status: 201, description: 'The article, as it now stands.', type: ArticleDto })
  @BadRequestResponse('The article is not archived, so there is nothing to restore.')
  @ForbiddenResponse('The role on the request is not one of `admin` or `editor`.')
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor')
  async restore(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.articles.restore(user, id);
  }

  /**
   * Whether an article like this one already exists.
   *
   * It compares the candidate against the corpus, which is the same work
   * a search does, so it is limited like one.
   */
  @Post('duplicate-check')
  @ApiOperation({
    summary: 'Check whether an article has been written already',
    description:
      'Compare a title, and optionally an error signature, against the ' +
      'corpus. The answer is the articles that may already be this one.\n\n' +
      'The work is the same work a search does, so the route is limited ' +
      'like one.',
  })
  @ApiBody({
    description: 'The candidate.',
    type: DuplicateCheckDto,
  })
  @ApiResponse({
    status: 201,
    description: 'The articles that may already be this one.',
    type: [ArticleSummaryDto],
  })
  @BadRequestResponse('The candidate broke a rule: a title that is too long, for instance.')
  @ForbiddenResponse('The role on the request is not one of `admin`, `editor` or `developer`.')
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  @Throttle({
    default: throttleLimit('duplicateCheck'),
  })
  async duplicateCheck(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DuplicateCheckDto,
  ) {
    return this.articles.duplicateCheck(user, dto.title, dto.errorSignature ?? '');
  }

  /**
   * The share links of a secret article.
   *
   * A link lets any signed-in colleague open an article they could not
   * otherwise read, so the routes that make and unmake one are guarded
   * like the other writes on an article: the roles that may contribute,
   * and then the narrower rule that it is the author or a curator.
   */
  @Get(':id/share-links')
  @ApiOperation({
    summary: "List an article's share links",
    description:
      'The links of this article that still work, newest first. A revoked ' +
      'link is not in the list: it no longer does anything, and it is on ' +
      'the audit record. Only the author of the article or a curator may ' +
      'see them.\n\n' +
      "A link's token is not in the answer. It is returned once, when the " +
      'link is created, so a link that has been lost is replaced rather ' +
      'than recovered.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiOkResponse({ description: 'The links that still work.', type: [ShareLinkDto] })
  @BadRequestResponse('The article is not one a link may be made for.')
  @ForbiddenResponse('The caller is neither the author of the article nor an editor.')
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async listShareLinks(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.articles.listShareLinks(user, id);
  }

  @Post(':id/share-links')
  @ApiOperation({
    summary: 'Create a share link for a secret article',
    description:
      'Create a link that lets any signed-in colleague who holds it open ' +
      'this article, whatever their access to its client. The body is still ' +
      'withheld until the reader reveals it, and a reveal through a link ' +
      'records the link it came through.\n\n' +
      'Only a `secret` article that is published or outdated can be shared, ' +
      'and only by its author or a curator. Requires one of the roles ' +
      '`admin`, `editor` or `developer`.\n\n' +
      'The token is in the answer to this call and in no other: create ' +
      'another link rather than asking for this one again.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiResponse({
    status: 201,
    description: 'The link, with the token to put in its URL.',
    type: CreatedShareLinkDto,
  })
  @BadRequestResponse('The article is not `secret`, or it is not published or outdated.')
  @ForbiddenResponse(
    'The role on the request is not one of `admin`, `editor` or `developer`, or the caller is neither the author nor an editor.',
  )
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  @Throttle({
    default: throttleLimit('articleWrite'),
  })
  async createShareLink(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.articles.createShareLink(user, id);
  }

  @Delete(':id/share-links/:linkId')
  @ApiOperation({
    summary: 'Revoke a share link',
    description:
      'Stop a link working. The next request that carries its token is ' +
      'refused with a 404. The link itself is kept on the record, so the ' +
      'hand that made it and the hand that took it back are both in the ' +
      'audit log.\n\n' +
      'Only the author of the article or a curator may revoke one. Requires ' +
      'one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: 'connection-pool-exhausted',
  })
  @ApiParam({
    name: 'linkId',
    description: "The link's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The link was revoked.', type: OkDto })
  @BadRequestResponse('The link id was not a uuid, or the article is not one a link may be made for.')
  @ForbiddenResponse(
    'The role on the request is not one of `admin`, `editor` or `developer`, or the caller is neither the author nor an editor.',
  )
  @NotFoundResponse('No article with that id or slug is visible to the caller, or no live link with that id on it.')
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  @Throttle({
    default: throttleLimit('articleWrite'),
  })
  async revokeShareLink(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('linkId', new ParseUUIDPipe()) linkId: string,
  ) {
    await this.articles.revokeShareLink(user, id, linkId);
    return { ok: true };
  }

  /**
   * Delete an article permanently.
   *
   * The guard keeps viewers out; the service then checks that the caller
   * is the author or a curator, which is narrower than the role list.
   */
  @Delete(':id')
  @ApiOperation({
    summary: 'Delete an article',
    description:
      'Delete an article permanently. It is not a retirement: the content ' +
      'goes, and there is no way to bring it back.\n\n' +
      'Only the author of the article or an editor may delete it. Requires ' +
      'one of the roles `admin`, `editor` or `developer`.',
  })
  @ApiParam({
    name: 'id',
    description: "The article's id, or its slug.",
    type: String,
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The article was deleted.', type: OkDto })
  @ForbiddenResponse(
    'The role on the request is not one of `admin`, `editor` or `developer`, or the caller is neither the author nor an editor.',
  )
  @NotFoundResponse('No article with that id or slug is visible to the caller.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin', 'editor', 'developer')
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.articles.remove(user, id);
    return { ok: true };
  }
}
