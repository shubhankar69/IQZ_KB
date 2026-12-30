import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { isUuid, limitParam, offsetParam, PAGINATION } from '@iqz-kb/shared';
import { BrowseService } from './browse.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  BadRequestResponse,
  InternalServerErrorResponse,
  UnauthorizedResponse,
} from '../../common/swagger/api-responses';
import { ArticleSummaryDto, BrowseTreeDto } from '../../common/dto/domain.dto';
import type { AuthenticatedUser } from '../../common/authenticated-user';

@ApiTags('browse')
@ApiBearerAuth()
@Controller('browse')
export class BrowseController {
  constructor(private readonly browse: BrowseService) {}

  /**
   * The shape of the knowledge base: the clients, the projects under
   * them, and how much each holds.
   */
  @Get()
  @ApiOperation({
    summary: 'Read the shape of the knowledge base',
    description:
      'The clients the caller may see, the projects under them, and how ' +
      'many articles each holds. It is the structure of the knowledge base ' +
      'without the articles: the articles themselves are fetched per ' +
      'group, a page at a time, so that opening the browse view costs the ' +
      'shape of the base rather than every article in it.\n\n' +
      'The counts are the articles the caller may discover, so a `secret ' +
      'article is counted for a curator, which is an administrator or an ' +
      'editor, and for its own author, and for nobody else.',
  })
  @ApiOkResponse({ description: 'The tree.', type: BrowseTreeDto })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async tree(@CurrentUser() user: AuthenticatedUser) {
    return this.browse.tree(user);
  }

  /**
   * A page of one group's articles.
   *
   * Which group is decided by what is asked for:
   *
   *   projectId=X: that project's articles
   *   clientId=X: that client's own articles, the ones in no project
   *   neither: the articles that belong to no client at all
   */
  @Get('articles')
  @ApiOperation({
    summary: 'List the articles in one group',
    description:
      'A page of articles from one group. The group is named by the ' +
      'filters: a `projectId` for that project, a `clientId` for the ' +
      'articles of that client that belong to no project, and neither for ' +
      'the articles that belong to no client at all. The list is ordered by ' +
      'the date the article was last changed, newest first.',
  })
  @ApiQuery({
    name: 'projectId',
    required: false,
    description: "The articles of this project. It cannot be combined with `clientId`.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiQuery({
    name: 'clientId',
    required: false,
    description:
      "The articles of this client that belong to no project. It cannot be " +
      'combined with `projectId`.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: `How many articles to return. Defaults to ${PAGINATION.defaultLimit} and is capped at ${PAGINATION.maxLimit}.`,
    type: Number,
    minimum: 1,
    maximum: PAGINATION.maxLimit,
    example: 50,
  })
  @ApiQuery({
    name: 'offset',
    required: false,
    description: `How many articles to skip. Defaults to 0 and is capped at ${PAGINATION.maxOffset}.`,
    type: Number,
    minimum: 0,
    maximum: PAGINATION.maxOffset,
    example: 0,
  })
  @ApiOkResponse({
    description: 'The articles on this page.',
    type: [ArticleSummaryDto],
  })
  @BadRequestResponse('A `clientId` or a `projectId` was not a uuid.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async articles(
    @CurrentUser() user: AuthenticatedUser,
    @Query('projectId') projectId?: string,
    @Query('clientId') clientId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    /**
     * The ids are checked before they reach the database.
     *
     * A `clientId` that is not a uuid is not a client, and a `projectId`
     * that is not a uuid is not a project. Left unchecked they reach
     * Postgres as parameters for uuid columns and come back as errors: a
     * 500 for something the caller got wrong.
     *
     * An empty value is not a uuid either, and it is the one the check
     * used to let through: `?clientId=` arrives as the empty string,
     * which is falsy, so the guard skipped it and the empty string went
     * to the database as the value of a uuid column.
     */
    for (const [name, value] of [
      ['projectId', projectId],
      ['clientId', clientId],
    ] as const) {
      if (value !== undefined && !isUuid(value)) {
        throw new BadRequestException(`"${name}" must be a uuid.`);
      }
    }

    return this.browse.articles(
      user,
      { projectId: projectId || undefined, clientId: clientId || undefined },
      limitParam(limit),
      offsetParam(offset),
    );
  }
}
