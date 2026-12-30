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
import { ClientsService } from './clients.service';
import { CreateClientDto, UpdateClientDto } from './clients.dto';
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
import { ClientSummaryDto } from '../../common/dto/domain.dto';
import { ClientRemoveResultDto } from './clients.response';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The clients.
 *
 * The projects have their own controller: they are a different thing,
 * with their own routes and their own rules.
 */
@ApiTags('clients')
@ApiBearerAuth()
@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @ApiOperation({
    summary: 'List the clients',
    description:
      'The active clients the caller may see. An admin or an editor sees ' +
      'every client; everybody else sees the clients they have been granted. ' +
      'A retired client is hidden from this list; the admin console is where ' +
      'it stays visible. The list is ordered by name.',
  })
  @ApiOkResponse({ description: 'Clients the signed-in user may see.', type: [ClientSummaryDto] })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async list(@CurrentUser() user: AuthenticatedUser) {
    return this.clients.listForUser(user);
  }

  /**
   * One client.
   */
  @Get(':id')
  @ApiOperation({
    summary: 'Read one client',
    description: 'One client, with the projects and articles it holds.',
  })
  @ApiParam({
    name: 'id',
    description: "The client's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The client.', type: ClientSummaryDto })
  @BadRequestResponse('The id was not a uuid.')
  @NotFoundResponse('No client with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async get(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.clients.get(user, id);
  }

  @Post()
  @ApiOperation({
    summary: 'Create a client',
    description:
      'Create a client. Its slug is the join between an identity provider ' +
      'group and the client, and a slug that is already taken is refused ' +
      'with a 409.\n\n' +
      'Requires the `admin` role.',
  })
  @ApiBody({ description: 'The client.', type: CreateClientDto })
  @ApiResponse({ status: 201, description: 'The client, as it was created.', type: ClientSummaryDto })
  @BadRequestResponse('The body was refused: a field that broke its rule.')
  @ForbiddenResponse('The role on the request is not `admin`.')
  @ConflictResponse('There is already a client with that slug.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin')
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateClientDto) {
    return this.clients.create(user, dto);
  }

  /**
   * Edit a client. The slug is fixed: it is the join between a Keycloak
   * group and a client.
   */
  @Patch(':id')
  @ApiOperation({
    summary: 'Edit a client',
    description:
      "Change a client's name, its description, or whether it is active. " +
      'The slug is fixed: it is the join between an identity provider ' +
      'group and a client, and changing it would silently revoke ' +
      "everybody's access.\n\n" +
      'A patch that carries none of the three fields is refused with a 400.\n\n' +
      'Requires the `admin` role.',
  })
  @ApiParam({
    name: 'id',
    description: "The client's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiBody({ description: 'The change.', type: UpdateClientDto })
  @ApiOkResponse({ description: 'The client, as it now stands.', type: ClientSummaryDto })
  @BadRequestResponse('The body was refused, or it carried nothing to change.')
  @ForbiddenResponse('The role on the request is not `admin`.')
  @NotFoundResponse('No client with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateClientDto,
  ) {
    return this.clients.update(user, id, dto);
  }

  /**
   * Remove a client.
   *
   * Refused while the client still has articles: the foreign key cascades,
   * so the delete would take them with it. Retire it instead.
   */
  @Delete(':id')
  @ApiOperation({
    summary: 'Remove a client',
    description:
      'Remove a client. Its projects go with it, stamped and hidden rather ' +
      'than deleted, so the deletion is on the record.\n\n' +
      'A client that still has articles is refused with a 400: the delete ' +
      'would take them with it. Retire the client instead.\n\n' +
      'Requires the `admin` role.',
  })
  @ApiParam({
    name: 'id',
    description: "The client's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The client was removed.', type: ClientRemoveResultDto })
  @BadRequestResponse('The client still has articles attached to it.')
  @ForbiddenResponse('The role on the request is not `admin`.')
  @NotFoundResponse('No client with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  @Roles('admin')
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.clients.remove(user, id);
  }
}
