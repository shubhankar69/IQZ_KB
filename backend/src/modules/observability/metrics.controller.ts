import { Controller, Get, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/roles.decorator';
import { MetricsService } from '../../common/metrics/metrics.service';
import {
  ForbiddenResponse,
  InternalServerErrorResponse,
  UnauthorizedResponse,
} from '../../common/swagger/api-responses';

/**
 * The counters.
 *
 * The route is behind the admin role, because the counters name the
 * routes the application has and how many of them were answered, and
 * that is a map of the application that a stranger does not need.
 *
 * A collector that cannot carry a bearer token is a collector that has
 * to be given a route it can reach without one, and that is a decision
 * for the deployment rather than for the application.
 */
@ApiTags('metrics')
@ApiBearerAuth()
@Controller('metrics')
@Roles('admin')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  @ApiOperation({
    summary: 'Read the counters',
    description:
      'The counters, in the Prometheus text format. They name the routes ' +
      'the application has and how many of them were answered, so the ' +
      'route is behind the `admin` role.\n\n' +
      'A collector that cannot carry a bearer token has to be given a ' +
      'route it can reach without one, and that is a decision for the ' +
      'deployment rather than for the application.',
  })
  @ApiProduces('text/plain')
  @ApiOkResponse({
    description:
      'The counters, in the Prometheus text format (version 0.0.4). The ' +
      'body is plain text rather than JSON.',
    schema: {
      type: 'string',
      example:
        '# HELP iqz_http_requests_total The number of requests answered.\n' +
        '# TYPE iqz_http_requests_total counter\n' +
        'iqz_http_requests_total{route="ArticlesController.list",status="200"} 42\n',
    },
  })
  @ForbiddenResponse('The role on the request is not `admin`.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  render(@Res() response: Response): void {
    response.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    response.send(this.metrics.render());
  }
}
