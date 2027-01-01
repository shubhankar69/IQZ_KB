import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ProjectsService } from './projects.service';
import { CreateProjectDto, UpdateProjectDto } from './projects.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  BadRequestResponse,
  ConflictResponse,
  ForbiddenResponse,
  InternalServerErrorResponse,
  NotFoundResponse,
  UnauthorizedResponse,
} from '../../common/swagger/api-responses';
import { ProjectSummaryDto } from '../../common/dto/domain.dto';
import { OkDto } from '../../common/dto/errors.dto';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The projects.
 *
 * Every project route lives under `/clients`, because a project only ever
 * means something in the context of its client. The controller carries no
 * prefix of its own so that all six routes sit together rather than being
 * split between two controllers.
 *
 * Reading a project is open to any signed-in reader who may see it.
 * Changing one is the administrator's: a client and the projects under
 * it are the shape of the knowledge base, and an editor curates the
 * articles and the tags rather than the structure they hang off.
 */
@ApiTags('projects')
@ApiBearerAuth()
@Controller()
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  /** Every project the user may see. */
  @Get('clients/projects')
  @ApiOperation({
    summary: 'List every project',
    description:
      'Every project the caller may see, across every client. The list is ' +
      'ordered by name.',
  })
  @ApiOkResponse({ description: 'The projects.', type: [ProjectSummaryDto] })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async listAll(@CurrentUser() user: AuthenticatedUser) {
    return this.projects.listAll(user);
  }

  /** The projects of one client. */
  @Get('clients/:id/projects')
  @ApiOperation({
    summary: 'List the projects of one client',
    description: 'The projects of one client.',
  })
  @ApiParam({
    name: 'id',
    description: "The client's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The projects.', type: [ProjectSummaryDto] })
  @BadRequestResponse('The id was not a uuid.')
  @NotFoundResponse('No client with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async listForClient(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.projects.listForClient(user, id);
  }

  /**
   * One project.
   */
  @Get('clients/projects/:id')
  @ApiOperation({
    summary: 'Read one project',
    description: 'One project, with the technology stack it is built with.',
  })
  @ApiParam({
    name: 'id',
    description: "The project's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @ApiOkResponse({ description: 'The project.', type: ProjectSummaryDto })
  @BadRequestResponse('The id was not a uuid.')
  @NotFoundResponse('No project with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async get(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.projects.get(user, id);
  }

  @Post('clients/projects')
  @ApiOperation({
    summary: 'Create a project',
    description:
      'Create a project under a client. Its slug is the join between an ' +
      'identity provider group and the project, and a slug that is already ' +
      'taken under the same client is refused with a 409.\n\n' +
      'Requires the `admin` role.',
  })
  @ApiBody({ description: 'The project.', type: CreateProjectDto })
  @ApiResponse({ status: 201, description: 'The project, as it was created.', type: ProjectSummaryDto })
  @BadRequestResponse('The body was refused: a field that broke its rule.')
  @ForbiddenResponse('The role on the request is not `admin`.')
  @ConflictResponse('That client already has a project with that slug.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin')
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateProjectDto) {
    return this.projects.create(user, dto);
  }

  /** Edit a project. */
  @Patch('clients/projects/:id')
  @ApiOperation({
    summary: 'Edit a project',
    description:
      "Change a project's name, its description, its repository, its " +
      'technology stack or its state. The client and the slug are fixed: a ' +
      'project does not move between clients, and its slug is its ' +
      'address.\n\n' +
      'A patch that carries none of the fields is refused with a 400.\n\n' +
      'Requires the `admin` role.',
  })
  @ApiParam({
    name: 'id',
    description: "The project's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @ApiBody({ description: 'The change.', type: UpdateProjectDto })
  @ApiOkResponse({ description: 'The project, as it now stands.', type: ProjectSummaryDto })
  @BadRequestResponse('The body was refused, or it carried nothing to change.')
  @ForbiddenResponse('The role on the request is not `admin`.')
  @NotFoundResponse('No project with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projects.update(user, id, dto);
  }

  /** Remove a project. Refused while it still has articles. */
  @Delete('clients/projects/:id')
  @ApiOperation({
    summary: 'Remove a project',
    description:
      'Remove a project. A project that still has articles is refused with ' +
      'a 400: the delete would take them with it. Archive those articles ' +
      'first.\n\n' +
      'Requires the `admin` role.',
  })
  @ApiParam({
    name: 'id',
    description: "The project's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @ApiOkResponse({ description: 'The project was removed.', type: OkDto })
  @BadRequestResponse('The project still has articles attached to it.')
  @ForbiddenResponse('The role on the request is not `admin`.')
  @NotFoundResponse('No project with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin')
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.projects.remove(user, id);
    return { ok: true };
  }
}
