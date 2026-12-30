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
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  isUuid,
  limitParam,
  offsetParam,
  PAGINATION,
  type AuditAction,
  type AuditEntityType,
} from '@iqz-kb/shared';
import { AdminUsersService } from './admin-users.service';
import { AdminAccessService } from './admin-access.service';
import { AdminAuditService } from './admin-audit.service';
import { ClientsService } from '../clients/clients.service';
import { GrantAccessDto, UserPatchDto } from './admin.dto';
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
  AdminUserDto,
  AuditLogPageDto,
  ClientAccessGrantDto,
  ClientSummaryDto,
} from '../../common/dto/domain.dto';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The admin console.
 *
 * Administrator-only. Everything here changes who can do what, so the
 * role is on the controller rather than on individual handlers: there is
 * no admin route that is only partly restricted.
 *
 * The controller is a thin adapter over three services, each with one
 * responsibility: the people, their access, and the record of what
 * happened.
 */
@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
@Roles('admin')
export class AdminController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly access: AdminAccessService,
    private readonly audit: AdminAuditService,
    private readonly clients: ClientsService,
  ) {}

  @Get('users')
  @ApiOperation({
    summary: 'List the users',
    description:
      'Every user, with the role in force, whether an administrator has ' +
      'pinned it, and how much they have written.',
  })
  @ApiOkResponse({ description: 'The users.', type: [AdminUserDto] })
  @ForbiddenResponse('The role on the request is not `admin`.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async listUsers(@CurrentUser() user: AuthenticatedUser) {
    return this.users.listUsers(user);
  }

  /**
   * One user.
   */
  @Get('users/:id')
  @ApiOperation({
    summary: 'Read one user',
    description: 'One user, with the role in force and the clients they may see.',
  })
  @ApiParam({
    name: 'id',
    description: "The user's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiOkResponse({ description: 'The user.', type: AdminUserDto })
  @BadRequestResponse('The id was not a uuid.')
  @ForbiddenResponse('The role on the request is not `admin`.')
  @NotFoundResponse('No user with that id.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async getUser(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.users.getUser(user, id);
  }

  /**
   * Change a user: their role, their name, whether they are active.
   *
   * The administrative writes are limited more tightly than a route in
   * general. These routes change who may do what, so they are the ones a
   * person uses least and a script should use least of all.
   */
  @Patch('users/:id')
  @ApiOperation({
    summary: 'Change a user',
    description:
      "Change a user's role, their name, or whether their account is " +
      'active. A role of `null` hands the role back to the identity ' +
      'provider.\n\n' +
      'An administrator cannot change their own role or deactivate their ' +
      'own account, and the last active administrator cannot be demoted or ' +
      'deactivated. Each of those is refused with a 400.',
  })
  @ApiParam({
    name: 'id',
    description: "The user's id.",
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiBody({ description: 'The change.', type: UserPatchDto })
  @ApiOkResponse({ description: 'The user, as it now stands.', type: AdminUserDto })
  @BadRequestResponse(
    'The body was refused, or the change is one an administrator may not make to themselves.',
  )
  @ForbiddenResponse('The role on the request is not `admin`.')
  @NotFoundResponse('No user with that id.')
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Throttle({
    default: throttleLimit('adminWrite'),
  })
  async updateUser(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UserPatchDto,
  ) {
    return this.users.updateUser(user, id, body);
  }

  @Get('client-access')
  @ApiOperation({
    summary: 'List the client access grants',
    description:
      'Every grant that gives somebody access to a client. A grant whose ' +
      'source is `keycloak` is reconciled from the identity provider\'s ' +
      'groups on every sign-in, so it cannot be revoked here.',
  })
  @ApiOkResponse({ description: 'The grants.', type: [ClientAccessGrantDto] })
  @ForbiddenResponse('The role on the request is not `admin`.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async listAccess(@CurrentUser() user: AuthenticatedUser) {
    return this.access.listAccess(user);
  }

  @Post('client-access')
  @ApiOperation({
    summary: 'Grant a user access to a client',
    description:
      'Give a user access to a client. The answer is the whole list of ' +
      'grants afterwards, not only the new one.',
  })
  @ApiBody({ description: 'The grant.', type: GrantAccessDto })
  @ApiResponse({
    status: 201,
    description: 'The grants, as they now stand.',
    type: [ClientAccessGrantDto],
  })
  @BadRequestResponse('The body was refused: an id that is not a uuid.')
  @ForbiddenResponse('The role on the request is not `admin`.')
  @NotFoundResponse('No user or no client with that id.')
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Throttle({
    default: throttleLimit('adminWrite'),
  })
  async grantAccess(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: GrantAccessDto,
  ) {
    return this.access.grantAccess(user, body.userId, body.clientId);
  }

  @Delete('client-access')
  @ApiOperation({
    summary: 'Revoke a user\'s access to a client',
    description:
      'Take a user\'s access to a client away. The answer is the whole ' +
      'list of grants afterwards, not only the one that was taken away.\n\n' +
      'A grant that comes from an identity provider group cannot be ' +
      'revoked here, and the request is refused with a 400 that says where ' +
      'to go instead.',
  })
  @ApiQuery({
    name: 'userId',
    required: true,
    description: 'The user whose access is being taken away.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiQuery({
    name: 'clientId',
    required: true,
    description: 'The client the access is being taken away from.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4d',
  })
  @ApiOkResponse({
    description: 'The grants, as they now stand.',
    type: [ClientAccessGrantDto],
  })
  @BadRequestResponse(
    'An id was not a uuid, or the grant comes from an identity provider group and cannot be revoked here.',
  )
  @ForbiddenResponse('The role on the request is not `admin`.')
  @NotFoundResponse('There is no such grant.')
  @UnauthorizedResponse()
  @TooManyRequestsResponse()
  @InternalServerErrorResponse()
  @Throttle({
    default: throttleLimit('adminWrite'),
  })
  async revokeAccess(
    @CurrentUser() user: AuthenticatedUser,
    @Query('userId') userId: string,
    @Query('clientId') clientId: string,
  ) {
    // Both are uuids. Checked here, because they are compared against
    // uuid columns and a value that is not one is an error inside
    // Postgres rather than a bad request at the edge.
    for (const [name, value] of [
      ['userId', userId],
      ['clientId', clientId],
    ] as const) {
      if (!isUuid(value)) {
        throw new BadRequestException(`"${name}" must be a uuid.`);
      }
    }

    return this.access.revokeAccess(user, userId, clientId);
  }

  /**
   * Every client, including the retired ones.
   *
   * The ordinary list only returns active clients, which is right for the
   * filters but wrong for the console: a retired client has to stay
   * visible there, or it cannot be restored.
   */
  @Get('clients')
  @ApiOperation({
    summary: 'List every client, including the retired ones',
    description:
      'The clients as the console sees them. The retired ones are here as ' +
      'well, because a client that cannot be seen cannot be restored.',
  })
  @ApiOkResponse({ description: 'The clients.', type: [ClientSummaryDto] })
  @ForbiddenResponse('The role on the request is not `admin`.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async listClients(@CurrentUser() user: AuthenticatedUser) {
    return this.clients.listAllForAdmin(user);
  }

  @Get('audit-log')
  @ApiOperation({
    summary: 'Read the audit log',
    description:
      'The record of what everybody did: every publish, edit, reveal and ' +
      'administrative change, and the sign-ins and refusals around them.\n\n' +
      'The read itself is on the record. An administrator who read the log ' +
      'and found nothing is not the same as an administrator who never read ' +
      'it, and only the record tells the two apart. The list is ordered by ' +
      'when the entry was written, newest first.',
  })
  @ApiQuery({
    name: 'action',
    required: false,
    description:
      'Only entries with this action. The vocabulary is closed: an action ' +
      'that is not in it is refused with a 400.',
    enum: [...AUDIT_ACTIONS],
    example: 'article.publish',
  })
  @ApiQuery({
    name: 'actorId',
    required: false,
    description: 'Only entries done by this user.',
    type: String,
    format: 'uuid',
    example: '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
  })
  @ApiQuery({
    name: 'entityType',
    required: false,
    description:
      'Only entries about this kind of thing. The vocabulary is closed: a ' +
      'type that is not in it is refused with a 400.',
    enum: [...AUDIT_ENTITY_TYPES],
    example: 'article',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: `How many entries to return. Defaults to 50 and is capped at ${PAGINATION.maxLimit}.`,
    type: Number,
    minimum: 1,
    maximum: PAGINATION.maxLimit,
    example: 50,
  })
  @ApiQuery({
    name: 'offset',
    required: false,
    description: `How many entries to skip. Defaults to 0 and is capped at ${PAGINATION.maxOffset}.`,
    type: Number,
    minimum: 0,
    maximum: PAGINATION.maxOffset,
    example: 0,
  })
  @ApiOkResponse({ description: 'A page of the audit log.', type: AuditLogPageDto })
  @BadRequestResponse(
    'A filter was refused: an action or an entity type that is not in the vocabulary, or an actor that is not a uuid.',
  )
  @ForbiddenResponse('The role on the request is not `admin`.')
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async auditLog(
    @CurrentUser() user: AuthenticatedUser,
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('entityType') entityType?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    /**
     * The filters are checked before they reach the database.
     *
     * The action and entity type come from a closed vocabulary, and the
     * actor is a uuid. An unknown action or a malformed uuid would
     * otherwise reach Postgres as a parameter and come back as an error:
     * a 500 for something the caller got wrong.
     */
    if (action && !AUDIT_ACTIONS.includes(action as AuditAction)) {
      throw new BadRequestException(
        `"${action}" is not an audit action. Use one of: ${AUDIT_ACTIONS.join(', ')}.`,
      );
    }

    if (entityType && !AUDIT_ENTITY_TYPES.includes(entityType as AuditEntityType)) {
      throw new BadRequestException(
        `"${entityType}" is not an audit entity type. Use one of: ${AUDIT_ENTITY_TYPES.join(', ')}.`,
      );
    }

    if (actorId && !isUuid(actorId)) {
      throw new BadRequestException('"actorId" must be a uuid.');
    }

    return this.audit.auditLog(user, {
      action: action || undefined,
      actorId: actorId || undefined,
      entityType: entityType || undefined,
      limit: limitParam(limit),
      offset: offsetParam(offset),
    });
  }
}
