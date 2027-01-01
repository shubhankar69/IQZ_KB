import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  canCurate,
  CURATOR_FILTERABLE_CLASSIFICATIONS,
  FILTERABLE_CLASSIFICATIONS,
  filterableClassifications,
  isSlug,
  isUuid,
  pageParam,
  SEARCH_DEFAULTS,
  SEARCHABLE_STATUSES,
  type DataClassification,
  type FilterableClassification,
  type SearchableStatus,
} from '../../shared';
import { SearchService } from './search.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { throttleLimit } from '../../common/throttle';
import {
  BadRequestResponse,
  InternalServerErrorResponse,
  TooManyRequestsResponse,
  UnauthorizedResponse,
} from '../../common/swagger/api-responses';
import { SearchResponseDto } from './search.response';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The tag that was refused, in a form that fits in a message.
 *
 * A tag that is too long is exactly the case where writing it out again
 * would make the message as long as the thing that was refused, so it is
 * cut.
 */
function refused(slug: string): string {
  return slug.length > 40 ? `"${slug.slice(0, 40)}..."` : `"${slug}"`;
}

@ApiTags('search')
@ApiBearerAuth()
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /**
   * A search is the most expensive thing this API does, so it is limited
   * more tightly than a route in general. The limit is applied by the
   * throttle guard, which counts every request, so what is written here
   * is the number that tightens the route's own bucket.
   */
  @Get()
  @ApiOperation({
    summary: 'Search the knowledge base',
    description:
      'Search the articles, ranked. The query is read three ways and the ' +
      'way it was read is in the answer: as plain text, as a stack trace, ' +
      'or as an error code.\n\n' +
      'The ranking is weighted text relevance first, with an exact ' +
      'fingerprint match, the verification rate, recency and popularity ' +
      'behind it. An article flagged as outdated is demoted but still ' +
      'reachable.\n\n' +
      'The answer carries the facets, so that the reader can narrow the ' +
      'results without asking again.\n\n' +
      'A `secret` article is in the results for a curator, which is an ' +
      'administrator or an editor, and for its own author. It is not in ' +
      'the results for anybody else. It stays reachable by its id or its ' +
      'slug, so a curator hands one over as a link.\n\n' +
      'The route is limited more tightly than one in general: a search ' +
      'reads the whole article corpus and writes a row of analytics for ' +
      'every call.',
  })
  @ApiQuery({
    name: 'q',
    required: false,
    description: `What to search for. At most ${SEARCH_DEFAULTS.maxQueryLength} characters. An empty query is allowed and returns the corpus in its ranked order.`,
    type: String,
    maxLength: SEARCH_DEFAULTS.maxQueryLength,
    example: 'Connection pool exhausted',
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
    name: 'tags',
    required: false,
    description:
      'Only articles carrying these tags, comma separated. At most ' +
      `${SEARCH_DEFAULTS.maxTags} tags; empty entries are dropped. Each ` +
      `tag must be a tag slug: lowercase letters and digits joined by ` +
      `single dashes, at most ${SEARCH_DEFAULTS.maxTagSlugLength} characters.`,
    type: String,
    example: 'spring-boot,postgresql',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    description:
      'Only articles with this status. A search reads published and ' +
      'outdated articles, so those are the two it may be narrowed to. ' +
      'Without it, both are returned.',
    enum: [...SEARCHABLE_STATUSES],
    example: 'outdated',
  })
  @ApiQuery({
    name: 'classification',
    required: false,
    description:
      'Only articles with this classification. A search may be narrowed to ' +
      'the three classifications that describe how an article is handled: ' +
      `${FILTERABLE_CLASSIFICATIONS.join(', ')}. A curator may also narrow it ` +
      'to `secret`, because a curator discovers every secret article; for ' +
      'anybody else `secret` is refused.',
    enum: [...CURATOR_FILTERABLE_CLASSIFICATIONS],
    example: 'client_internal',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    description:
      `Which page of results, counting from one. At most ` +
      `${SEARCH_DEFAULTS.maxPage}. A page past the ceiling is clamped to it.`,
    type: Number,
    minimum: 1,
    maximum: SEARCH_DEFAULTS.maxPage,
    example: 1,
  })
  @ApiOkResponse({ description: 'The results, and the facets.', type: SearchResponseDto })
  @BadRequestResponse(
    'The query was refused: a `clientId` or `projectId` that is not a uuid, a `status` that is not one a search reads, a `classification` that is not one a filter may name, a query longer than the limit, or more tags than the limit allows, or a tag that is not a tag slug.',
  )
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Throttle({
    default: throttleLimit('search'),
  })
  async query(
    @CurrentUser() user: AuthenticatedUser,
    /**
     * The type is written out on purpose. A parameter with a default and no
     * annotation is emitted as `Object`, which is what the validation pipe
     * reads to decide whether the value is a primitive it should coerce. As
     * `Object` it was left exactly as Express parsed it, so a repeated
     * parameter arrived as an array and crashed the classifier.
     */
    @Query('q') q: string = '',
    @Query('clientId') clientId?: string,
    @Query('projectId') projectId?: string,
    @Query('tags') tags?: string,
    @Query('page') page?: string,
    @Query('status') status?: string,
    @Query('classification') classification?: string,
  ) {
    /**
     * The filters are checked before they reach the database.
     *
     * A `clientId` that is not a uuid is not a client, and a `page` that is
     * not a number is not a page. Left unchecked they reach Postgres as
     * parameters and come back as errors: a 500 for something the caller
     * got wrong.
     */
    for (const [name, value] of [
      ['clientId', clientId],
      ['projectId', projectId],
    ] as const) {
      if (value && !isUuid(value)) {
        throw new BadRequestException(`"${name}" must be a uuid.`);
      }
    }

    /**
     * The status is checked against the two a search reads.
     *
     * A status is an enum in the database, so a value that is not one of
     * them would reach Postgres as a parameter and come back as an error:
     * a 500 for something the caller got wrong. A draft or an archived
     * article is not in a search either, so naming one is refused here
     * rather than answered with an empty page that looks like a result.
     */
    if (status && !SEARCHABLE_STATUSES.includes(status as SearchableStatus)) {
      throw new BadRequestException(
        `"status" must be one of: ${SEARCHABLE_STATUSES.join(', ')}.`,
      );
    }

    /**
     * The classification is checked against the ones this reader may name.
     *
     * A curator holds the whole knowledge base, the secret articles in it
     * included, so a curator may filter for them. Everybody else may not:
     * a secret article is discoverable only by a curator and by its own
     * author, and a filter is not a way to narrow to your own articles,
     * it is a way to ask the knowledge base a question about itself.
     *
     * `secret` is refused on its own, with its own message, because it is
     * not a mistake the way an unknown value is. It is a real
     * classification, and naming it asks for the secret articles of the
     * knowledge base. Refusing it says so, where an empty page would say
     * nothing and look like a search that found nothing.
     *
     * A value that is not a classification at all is refused for the same
     * reason the status is: it would reach Postgres as an enum cast and
     * come back as a 500 for something the caller got wrong.
     */
    const classifications = filterableClassifications(user.role);

    if (classification === 'secret' && !canCurate(user.role)) {
      throw new BadRequestException(
        '"classification" cannot be filtered by "secret": a secret article is discoverable only by a curator or by its own author.',
      );
    }

    if (
      classification &&
      !classifications.includes(classification as DataClassification)
    ) {
      throw new BadRequestException(
        `"classification" must be one of: ${classifications.join(', ')}.`,
      );
    }

    /**
     * The size of a search is checked too, for the same reason and one
     * more: cost. Neither the query nor the tag list is bounded by
     * anything but the URL, and both are paid for per row the database
     * examines. The limits are the point at which a search stops being a
     * search.
     */
    if (q.length > SEARCH_DEFAULTS.maxQueryLength) {
      throw new BadRequestException(
        `"q" must be at most ${SEARCH_DEFAULTS.maxQueryLength} characters.`,
      );
    }

    // Empty entries are dropped first: `a,,b` is two tags, not three.
    const tagSlugs = tags
      ? tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean)
      : [];

    if (tagSlugs.length > SEARCH_DEFAULTS.maxTags) {
      throw new BadRequestException(
        `"tags" must contain at most ${SEARCH_DEFAULTS.maxTags} tags.`,
      );
    }

    /**
     * Each tag is checked as well as counted.
     *
     * The count was bounded and the tags themselves were not, and the
     * tags are written into the search log as jsonb: twenty slugs of
     * eight kilobytes each are a hundred and sixty kilobytes per
     * request, in a table that nothing ever rewrites.
     *
     * A slug is made by `slugify`, so it has a shape and a length, and
     * the shape is what says that a caller is naming a tag rather than
     * sending something else.
     */
    for (const slug of tagSlugs) {
      if (slug.length > SEARCH_DEFAULTS.maxTagSlugLength) {
        throw new BadRequestException(
          `"tags" contains ${refused(slug)}, which must be at most ${SEARCH_DEFAULTS.maxTagSlugLength} characters.`,
        );
      }

      if (!isSlug(slug)) {
        throw new BadRequestException(
          `"tags" contains ${refused(slug)}, which must be a tag slug: ` +
            'lowercase letters and digits joined by single dashes.',
        );
      }
    }

    return this.search.search(user, {
      query: q ?? '',
      filters: {
        clientId: clientId || undefined,
        projectId: projectId || undefined,
        tags: tagSlugs,
        status: status ? (status as SearchableStatus) : undefined,
        classification: classification
          ? (classification as FilterableClassification)
          : undefined,
      },
      /**
       * The page is capped here rather than in the service, because the
       * cap is part of what the route accepts: a page past the ceiling is
       * a bad request, and the caller should hear about it rather than
       * receive an empty page.
       */
      page: pageParam(page, SEARCH_DEFAULTS.maxPage),
    });
  }
}
