import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { DASHBOARD_BUCKETS, DASHBOARD_RANGES, enumParam, limitParam } from '../../shared';
import { AnalyticsService } from './analytics.service';
import { DashboardService } from './dashboard.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  InternalServerErrorResponse,
  UnauthorizedResponse,
} from '../../common/swagger/api-responses';
import {
  ArticleHealthEntryDto,
  CoverageEntryDto,
  DashboardArticleHealthDto,
  DashboardContributorsDto,
  DashboardReadershipDto,
  DashboardSummaryDto,
  DashboardTimeseriesDto,
  UnmetDemandEntryDto,
} from '../../common/dto/domain.dto';
import { MySearchEntryDto } from './analytics.response';
import type { AuthenticatedUser } from '../../common/authenticated-user';

@ApiTags('analytics')
@ApiBearerAuth()
@Controller('dashboard')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly dashboard: DashboardService,
  ) {}

  @Get('unmet-demand')
  @ApiOperation({
    summary: 'List the questions the knowledge base failed to answer',
    description:
      'The searches that returned nothing, ranked by how often each one ' +
      'has been asked. The count is the whole point: a question asked ' +
      'twenty-nine times outranks one asked once.\n\n' +
      'Whose searches appear is decided by the read rules: an ' +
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
      'in the knowledge base, and this is where the gaps are listed.\n\n' +
      'The count is of the articles the caller may see, so the tags ' +
      'describe the same corpus as the rest of the dashboard: a ' +
      'curator\'s counts are of the whole base and a reader\'s are of ' +
      'the part their grants reach.',
  })
  @ApiOkResponse({ description: 'The tags, with the number of articles that carry them.', type: [CoverageEntryDto] })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async coverage(@CurrentUser() user: AuthenticatedUser) {
    return this.analytics.coverage(user);
  }

  @Get('summary')
  @ApiOperation({
    summary: 'The numbers at the top of the dashboard',
    description:
      'The counts of the articles, the counts of the period, and the ' +
      'verdicts on the fixes.\n\n' +
      'Whose rows are counted is decided by the read rules: an ' +
      'administrator sees every row and everybody else sees their own. ' +
      'The `scope` field says which of the two the answer is.',
  })
  @ApiQuery({
    name: 'range',
    required: false,
    description: 'The window the period counts are measured over. Defaults to 30 days.',
    enum: DASHBOARD_RANGES,
    example: '30d',
  })
  @ApiOkResponse({ description: 'The counts.', type: DashboardSummaryDto })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async summary(@CurrentUser() user: AuthenticatedUser, @Query('range') range?: string) {
    return this.dashboard.summary(user, this.range(range));
  }

  @Get('timeseries')
  @ApiOperation({
    summary: 'The dashboard series, one point per bucket',
    description:
      'What happened over the window: the articles written and ' +
      'published, the searches made and the searches that found ' +
      'nothing, and the articles read.\n\n' +
      'The bucket is derived from the range when the caller does not ' +
      'name one: days for a window of days, months for a window of a ' +
      'year. A bucket with nothing in it is a bucket with a zero in ' +
      'it.\n\n' +
      'The search rows are swept on a retention window, so a window ' +
      'longer than that has no searches in its earlier part. The ' +
      '`searchWindowFrom` field says where the search data starts.',
  })
  @ApiQuery({
    name: 'range',
    required: false,
    description: 'The window the series covers. Defaults to 30 days.',
    enum: DASHBOARD_RANGES,
    example: '30d',
  })
  @ApiQuery({
    name: 'bucket',
    required: false,
    description: 'How wide one bucket is. Derived from the range when it is absent.',
    enum: DASHBOARD_BUCKETS,
    example: 'day',
  })
  @ApiOkResponse({ description: 'The points, first to last.', type: DashboardTimeseriesDto })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async timeseries(
    @CurrentUser() user: AuthenticatedUser,
    @Query('range') range?: string,
    @Query('bucket') bucket?: string,
  ) {
    return this.dashboard.timeseries(user, this.range(range), this.bucket(bucket));
  }

  @Get('contributors')
  @ApiOperation({
    summary: 'The people who published the most articles, over the window',
    description:
      'Who put the most articles into circulation in the window, and ' +
      'how many.\n\n' +
      'The count is of the published articles: an article that was ' +
      'published and then marked as out of date still counts, and a ' +
      'draft does not. The publisher is the person the article says ' +
      'published it, which is not always the person who wrote it.\n\n' +
      'The counts line up with the buckets of the window, so the ' +
      'answer says both who published the most and when.\n\n' +
      'Whose articles are counted is decided by the read rules.',
  })
  @ApiQuery({
    name: 'range',
    required: false,
    description: 'The window the count is measured over. Defaults to 30 days.',
    enum: DASHBOARD_RANGES,
    example: '30d',
  })
  @ApiQuery({
    name: 'bucket',
    required: false,
    description: 'How wide one bucket is. Derived from the range when it is absent.',
    enum: DASHBOARD_BUCKETS,
    example: 'day',
  })
  @ApiOkResponse({ description: 'The people, most articles first.', type: DashboardContributorsDto })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async contributors(
    @CurrentUser() user: AuthenticatedUser,
    @Query('range') range?: string,
    @Query('bucket') bucket?: string,
  ) {
    return this.dashboard.contributors(user, this.range(range), this.bucket(bucket));
  }

  @Get('readership')
  @ApiOperation({
    summary: 'The articles people read',
    description:
      'The articles read inside the window, most read first, with the ' +
      'share of verdicts that said each fix worked.',
  })
  @ApiQuery({
    name: 'range',
    required: false,
    description: 'The window the reads are counted over. Defaults to 30 days.',
    enum: DASHBOARD_RANGES,
    example: '30d',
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
  @ApiOkResponse({ description: 'The articles, most read first.', type: DashboardReadershipDto })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async readership(
    @CurrentUser() user: AuthenticatedUser,
    @Query('range') range?: string,
    @Query('limit') limit?: string,
  ) {
    return this.dashboard.readership(user, this.range(range), limitParam(limit));
  }

  @Get('article-health')
  @ApiOperation({
    summary: 'The articles that need somebody to look at them',
    description:
      'Three lists: the articles marked as out of date, the ones ' +
      'nobody has touched for a long time, and the ones nobody has ' +
      'verified.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'How many entries each list returns. Defaults to 50 and is capped at 200.',
    type: Number,
    minimum: 1,
    maximum: 200,
    example: 50,
  })
  @ApiOkResponse({ description: 'The three lists.', type: DashboardArticleHealthDto })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async articleHealth(@CurrentUser() user: AuthenticatedUser, @Query('limit') limit?: string) {
    return this.dashboard.articleHealth(user, limitParam(limit));
  }

  /**
   * The window, or the default.
   *
   * A window that is not one of the three is refused rather than
   * rounded to the nearest one that exists: a caller asking for a year
   * is not to be given a month and told it was a year.
   */
  private range(value?: string): '30d' | '90d' | '12m' {
    const range = enumParam(value, DASHBOARD_RANGES);

    if (range === undefined && value !== undefined && value.trim() !== '') {
      throw new BadRequestException(
        `"range" must be one of: ${DASHBOARD_RANGES.join(', ')}.`,
      );
    }

    return range ?? '30d';
  }

  /**
   * The bucket, or none.
   *
   * None means the service derives it from the range.
   */
  private bucket(value?: string): 'day' | 'month' | undefined {
    const bucket = enumParam(value, DASHBOARD_BUCKETS);

    if (bucket === undefined && value !== undefined && value.trim() !== '') {
      throw new BadRequestException(
        `"bucket" must be one of: ${DASHBOARD_BUCKETS.join(', ')}.`,
      );
    }

    return bucket;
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
