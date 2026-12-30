import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { limitParam } from '@iqz-kb/shared';
import { AnalyticsService } from './analytics.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  InternalServerErrorResponse,
  UnauthorizedResponse,
} from '../../common/swagger/api-responses';
import { CoverageEntryDto, UnmetDemandEntryDto } from '../../common/dto/domain.dto';
import { MySearchEntryDto } from './analytics.response';
import type { AuthenticatedUser } from '../../common/authenticated-user';

@ApiTags('analytics')
@ApiBearerAuth()
@Controller('dashboard')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('unmet-demand')
  @ApiOperation({
    summary: 'List the questions the knowledge base failed to answer',
    description:
      'The searches that returned nothing, ranked by how often each one ' +
      'has been asked. The count is the whole point: a question asked ' +
      'twenty-nine times outranks one asked once.\n\n' +
      'Whose searches appear is decided by the read policy: an ' +
      'administrator sees every row and a developer sees only their own. ' +
      'An administrator reading the whole list is recorded in the audit ' +
      'log.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'How many entries to return. Defaults to 50 and is capped at 200.',
    type: Number,
    minimum: 1,
    maximum: 200,
    example: 50,
  })
  @ApiOkResponse({ description: 'The unanswered questions.', type: [UnmetDemandEntryDto] })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async unmetDemand(@CurrentUser() user: AuthenticatedUser, @Query('limit') limit?: string) {
    return this.analytics.unmetDemand(user, limitParam(limit));
  }

  @Get('coverage')
  @ApiOperation({
    summary: 'List the tags the knowledge base is thin on',
    description:
      'How many articles carry each tag. A tag with very few is a gap ' +
      'in the knowledge base, and this is where the gaps are listed.',
  })
  @ApiOkResponse({ description: 'The tags, with the number of articles that carry them.', type: [CoverageEntryDto] })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async coverage(@CurrentUser() user: AuthenticatedUser) {
    return this.analytics.coverage(user);
  }
}

@ApiTags('analytics')
@ApiBearerAuth()
@Controller('me')
export class MySearchesController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('searches')
  @ApiOperation({
    summary: 'List the signed-in user\'s recent searches',
    description:
      'The caller\'s own recent searches, so that they can pick up where ' +
      'they left off. It is their own and nobody else\'s.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'How many searches to return. Defaults to 25.',
    type: Number,
    minimum: 1,
    example: 25,
  })
  @ApiOkResponse({ description: 'The searches.', type: [MySearchEntryDto] })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async searches(@CurrentUser() user: AuthenticatedUser, @Query('limit') limit?: string) {
    return this.analytics.mySearches(user, limitParam(limit, 25));
  }
}
