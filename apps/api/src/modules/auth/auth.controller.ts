import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthMeResponse } from '@iqz-kb/shared';
import { ClientsService } from '../clients/clients.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  InternalServerErrorResponse,
  UnauthorizedResponse,
} from '../../common/swagger/api-responses';
import { AuthMeResponseDto } from './auth.response';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The SPA performs the authorization-code + PKCE exchange directly against
 * Keycloak, so the API has no login or callback endpoints. It only ever
 * verifies tokens that the SPA already holds.
 */
@ApiTags('auth')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  constructor(private readonly clients: ClientsService) {}

  @Get('me')
  @ApiOperation({
    summary: 'Read the signed-in user',
    description:
      'Who the caller is, what role they hold and which clients they may ' +
      'see.\n\n' +
      'The principal is resolved from the database on every request rather ' +
      'than from the token, so a role change or a revoked client grant ' +
      'takes effect at once rather than at the next sign-in.',
  })
  @ApiOkResponse({
    description: 'The current user, their role, and their client access.',
    type: AuthMeResponseDto,
  })
  @UnauthorizedResponse()
  @InternalServerErrorResponse()
  async me(@CurrentUser() user: AuthenticatedUser): Promise<AuthMeResponse> {
    const clients = await this.clients.listForUser(user);
    return { user, clients };
  }
}
